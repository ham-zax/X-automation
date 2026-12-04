import { getAppState, setAppState, runStoreTransaction, getGrowthOperatorDelegation, getCandidate } from './store.js';
import { DomainValidationError } from './errors.js';

const KEY = 'persona_daily_tone:v1';
const PREVIOUS_KEY = 'persona_daily_tone_prev:v1';
const MAX_INFLUENCE = 0.45;
const DEFAULT_TIME_ZONE = 'Asia/Kolkata';
const MOODS = Object.freeze({
  sharp_builder: { enthusiasm: 1, warmth: 1, playfulness: 0, dailyReplyTargetBand: [10, 15], cue: 'Use crisp peer energy and concrete systems or UI judgment. Use plain words and cut filler.' },
  relaxed_peer: { enthusiasm: 1, warmth: 2, playfulness: 0, dailyReplyTargetBand: [8, 12], cue: 'Offer a warm, easygoing peer reaction or light observation. Keep it concise and unhurried.' },
  curious_tinkerer: { enthusiasm: 1, warmth: 1, playfulness: 0, dailyReplyTargetBand: [8, 13], cue: 'Take an interest in how the build or workflow behaves. Ask at most one simple, natural question if recent replies did not ask one. Avoid launch quizzes.' },
  dry_skeptic: { enthusiasm: 0, warmth: 1, playfulness: 1, dailyReplyTargetBand: [6, 10], cue: 'Use plain dry wit or calm pushback for impersonal hype or low-effort claims. Treat honest builders with respect.' },
  low_energy_minimal: { enthusiasm: 0, warmth: 1, playfulness: 0, dailyReplyTargetBand: [3, 6], cue: 'Raise the bar for speaking. Use a short, low-key reply of 4–12 words when the thought fits, or skip filler.' },
});
const LEGACY_MOODS = Object.freeze({
  focused: 'sharp_builder', energized: 'sharp_builder',
  warm: 'relaxed_peer', cheerful: 'relaxed_peer', playful: 'relaxed_peer',
  curious: 'curious_tinkerer', wry: 'dry_skeptic',
});

export const DAILY_TONE_RUBRIC = Object.freeze({
  neutral: { enthusiasm: 0, warmth: 1, playfulness: 0, dailyReplyTargetBand: [8, 12], cue: 'Use the natural human voice appropriate to this conversation; add no extra tilt.' },
  ...MOODS,
  ...Object.fromEntries(Object.entries(LEGACY_MOODS).map(([key, mood]) => [key, MOODS[mood]])),
});

export function istEnergyRhythm(now = Date.now(), timeZone = process.env.X_PERSONA_TIMEZONE || DEFAULT_TIME_ZONE) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const localHour = Number(parts.find(part => part.type === 'hour').value);
  const minutes = 60 * localHour + Number(parts.find(part => part.type === 'minute').value);
  if (minutes >= 510 && minutes < 720) {
    return { localHour, band: 'morning_peak', guidance: 'Use crisp technical judgment when the source earns it.' };
  }
  if (minutes >= 720 && minutes < 1080) {
    return { localHour, band: 'midday_build', guidance: 'Favor concrete build details and practical tradeoffs when relevant.' };
  }
  if (minutes >= 1080 && minutes < 1380) {
    return { localHour, band: 'evening_peer', guidance: 'Favor brief, easygoing peer conversation when it fits.' };
  }
  return { localHour, band: 'late_quiet', guidance: 'Keep replies low-key and speak only when there is a good reason.' };
}

function dateContext(now = Date.now()) {
  if (!Number.isFinite(now)) throw new DomainValidationError('Daily tone requires a numeric timestamp.');
  const timeZone = process.env.X_PERSONA_TIMEZONE || DEFAULT_TIME_ZONE;
  const day = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  return { day, timeZone };
}

function nextDayBoundary(now, day) {
  // Find the actual local midnight, including 23/25-hour daylight-saving days.
  let low = Math.floor(now);
  let high = low + 48 * 60 * 60_000;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (dateContext(middle).day === day) low = middle;
    else high = middle;
  }
  return high;
}

export function getDailyPersonaTone({ now = Date.now() } = {}) {
  const context = dateContext(now);
  const rhythm = istEnergyRhythm(now, context.timeZone);
  const raw = getAppState(KEY, null);
  const saved = raw ? JSON.parse(raw) : null;
  if (saved && saved.day === context.day && saved.timeZone === context.timeZone && saved.selectedAt <= now && now < saved.expiresAt) {
    if (!Object.hasOwn(DAILY_TONE_RUBRIC, saved.mode) || !Number.isFinite(saved.influence) || saved.influence < 0 || saved.influence > MAX_INFLUENCE) throw new Error('Stored daily tone is invalid.');
    return { ...saved, active: true, rubric: DAILY_TONE_RUBRIC[saved.mode], rhythm };
  }
  return { ...context, mode: 'neutral', influence: 0, source: 'default', active: false, rubric: DAILY_TONE_RUBRIC.neutral, interpretation: 'writing_preference_only', rhythm };
}

export function setDailyPersonaTone(input, { actor = 'agent', now = Date.now() } = {}) {
  const mode = String(input?.mode || '');
  const influence = input?.influence == null ? 0.1 : Number(input.influence);
  const reason = String(input?.reason || '').trim();
  const sourceReferences = [...new Set(Array.isArray(input?.sourceReferences) ? input.sourceReferences.map(String) : [])];
  if (!Object.hasOwn(DAILY_TONE_RUBRIC, mode) || !Number.isFinite(influence) || influence < 0 || influence > MAX_INFLUENCE || !reason || reason.length > 1000 || sourceReferences.length > 20) {
    throw new DomainValidationError(`Daily tone requires a valid mode, a reason, and influence between 0 and ${MAX_INFLUENCE}.`);
  }
  if (!['human', 'agent'].includes(actor)) throw new DomainValidationError('Unsupported daily tone actor.');
  return runStoreTransaction(() => {
    const current = getDailyPersonaTone({ now });
    const { day, timeZone } = current;
    const previousDay = new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10);
    const lastSaved = JSON.parse(getAppState(KEY, 'null'));
    const previousSaved = JSON.parse(getAppState(PREVIOUS_KEY, 'null'));
    const previous = [lastSaved, previousSaved].find(tone => tone?.day === previousDay && tone.timeZone === timeZone) || null;
    let delegationRevision = null;
    if (actor === 'agent') {
      const grant = getGrowthOperatorDelegation();
      if (grant.state !== 'running') throw new DomainValidationError('Agent daily tone selection requires a running Growth Operator delegation.');
      delegationRevision = grant.revision;
      if (current.active) throw new DomainValidationError('The daily tone is already selected; only the owner can override it before expiry.');
      if (!sourceReferences.length || sourceReferences.some(reference => !getCandidate(reference))) throw new DomainValidationError('Agent daily tone requires references to observed candidates stored in Growth OS.');
      if (previous && (LEGACY_MOODS[previous.mode] || previous.mode) === (LEGACY_MOODS[mode] || mode)) {
        throw new DomainValidationError('Daily tone cannot repeat the immediately preceding day mood.');
      }
    }
    const saved = {
      day, timeZone, mode, influence, reason, sourceReferences,
      source: actor === 'human' ? 'owner_override' : 'agent_context', delegationRevision,
      selectedAt: now, expiresAt: nextDayBoundary(now, day),
      interpretation: 'writing_preference_only',
      boundaries: [
        'Use this preference for register, brevity and selectivity. Private mood and emotional history require evidence.',
        'Purpose, source context, factual grounding, identity and relationship fit outrank this preference.',
        'It cannot change relevance scoring, route selection, approval, health, quotas or publication authority.',
        'Influence is a preference-strength ceiling, not a measurable percentage of model output.',
      ],
    };
    setAppState(PREVIOUS_KEY, JSON.stringify(previous));
    setAppState(KEY, JSON.stringify(saved));
    return getDailyPersonaTone({ now });
  });
}
