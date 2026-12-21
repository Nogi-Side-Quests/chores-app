// One tick every 30 seconds. Every job is idempotent (job_runs table), so restarts are safe.
import { generateDay, escalateOverdue, applyStreakFreezes } from './rules/chores.js';
import { closeBounties } from './rules/bounties.js';
import { closeWeek, monthlyBoost } from './rules/social.js';
import { weeklyPersonalBadges } from './rules/personal.js';

export function tick(ctx) {
  const steps = [applyStreakFreezes, generateDay, escalateOverdue, closeBounties, closeWeek, weeklyPersonalBadges, monthlyBoost];
  for (const step of steps) {
    try { step(ctx); } catch (e) { console.error(`[scheduler] ${step.name}:`, e); }
  }
}

export function startScheduler(ctx, everyMs = 30000) {
  tick(ctx);
  return setInterval(() => tick(ctx), everyMs);
}
