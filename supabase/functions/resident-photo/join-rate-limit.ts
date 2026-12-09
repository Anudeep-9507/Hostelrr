export type JoinSubmissionRateLimitResult =
  | { allowed: true }
  | { allowed: false; status: 429 | 503; message: string };

export async function enforceJoinSubmissionRateLimit(
  ip: string | null,
  hashIp: (value: string) => Promise<string>,
  consume: (ipHash: string) => Promise<{ data: unknown; error: unknown }>,
): Promise<JoinSubmissionRateLimitResult> {
  const trustedIp = ip?.trim();
  if (!trustedIp || trustedIp.length > 128 || trustedIp.includes(',')) {
    return {
      allowed: false,
      status: 503,
      message: 'Trusted client IP unavailable; join submission is temporarily unavailable.',
    };
  }

  const { data: hits, error } = await consume(await hashIp(trustedIp));
  if (error) throw error;
  if (Number(hits) > 10) {
    return { allowed: false, status: 429, message: 'Too many join requests. Try again later.' };
  }

  return { allowed: true };
}
