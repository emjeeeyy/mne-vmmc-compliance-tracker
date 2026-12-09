/**
 * Stress test (Chapter 3 §3.6.2): many signed-in users opening their screens at the same moment.
 * Target: typical answers under 3s with 50 to 300 users; fail on any answer over 10s or any error.
 *
 * Signing in needs an emailed code, so the script does not sign in. Give it the access tokens of test accounts that are
 * already signed in (a real load is many people already signed in, not many simultaneous sign-ins):
 *
 *   STRESS_STAFF_TOKEN=... STRESS_ADMIN_TOKEN=... npx ts-node scripts/stress-test.ts [users] [baseUrl]
 *
 * One user in ten is an administrator. It only reads, but every request is written to the audit log, which cannot be
 * cleared. The server allows 120 requests a minute per route from one address (app.module.ts), so more than 120 users
 * from one computer need that limit raised on the server being tested, or the answers are refusals (429).
 */
const USERS = Number(process.argv[2] ?? 50);
const BASE_URL = process.argv[3] ?? 'http://localhost:8443/api';
const SLOW_THRESHOLD_MS = 3000;
const FAIL_THRESHOLD_MS = 10000;

const SCREENS = {
  staff: ['/dashboard/overview', '/me/compliance-summary', '/me/documents', '/me/notifications'],
  admin: ['/dashboard/overview', '/registry/ape', '/review-queue', '/me/notifications'],
};

interface Timing {
  label: string;
  ms: number;
  status: number;
}

async function timed(label: string, url: string, token: string): Promise<Timing> {
  const start = Date.now();
  try {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    await res.arrayBuffer(); // the answer is not "received" until its body is
    return { label, ms: Date.now() - start, status: res.status };
  } catch {
    return { label, ms: Date.now() - start, status: -1 };
  }
}

async function main() {
  const staffToken = process.env.STRESS_STAFF_TOKEN;
  const adminToken = process.env.STRESS_ADMIN_TOKEN;
  if (!staffToken || !adminToken) {
    console.error('Set STRESS_STAFF_TOKEN and STRESS_ADMIN_TOKEN (see the comment at the top of this script).');
    process.exit(2);
  }

  console.log(`${USERS} users at once against ${BASE_URL}`);
  const start = Date.now();
  const all = (
    await Promise.all(
      Array.from({ length: USERS }, (_, i) => {
        const role = i % 10 === 9 ? 'admin' : 'staff';
        const token = role === 'admin' ? adminToken : staffToken;
        return Promise.all(SCREENS[role].map((path) => timed(`${role} ${path}`, `${BASE_URL}${path}`, token)));
      }),
    )
  ).flat();
  const seconds = (Date.now() - start) / 1000;

  const failed = all.filter((t) => t.status < 200 || t.status >= 300);
  const times = all.map((t) => t.ms).sort((a, b) => a - b);
  const at = (share: number) => times[Math.min(times.length - 1, Math.floor(times.length * share))] ?? 0;
  const summary = {
    users: USERS,
    requests: all.length,
    seconds: Number(seconds.toFixed(1)),
    requestsPerSecond: Number((all.length / seconds).toFixed(1)),
    failed: failed.length,
    over3s: times.filter((ms) => ms > SLOW_THRESHOLD_MS).length,
    over10s: times.filter((ms) => ms > FAIL_THRESHOLD_MS).length,
    medianMs: at(0.5),
    p95Ms: at(0.95),
    slowestMs: times[times.length - 1] ?? 0,
  };
  if (failed.length > 0) {
    const byStatus: Record<string, number> = {};
    for (const f of failed) byStatus[`${f.label}:${f.status}`] = (byStatus[`${f.label}:${f.status}`] ?? 0) + 1;
    console.log('Failures (screen:status -> count):', byStatus);
  }
  console.log('RESULT ' + JSON.stringify(summary));

  const pass = summary.failed === 0 && summary.over10s === 0;
  console.log(pass ? 'PASS: no errors and nothing over 10s' : 'FAIL: errors or answers over 10s');
  process.exit(pass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
