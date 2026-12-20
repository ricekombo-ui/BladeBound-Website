// Where to send someone after AMC sign-in. Only the studio and AMC pages are
// allowed, so a crafted login link can't bounce people to another site.
export function safeNext(next: string | null | undefined) {
  if (next === "/studio") return "/studio";
  if (next && /^\/amc\/[a-z-]+$/.test(next) && next !== "/amc/login") return next;
  return "/amc/dashboard";
}
