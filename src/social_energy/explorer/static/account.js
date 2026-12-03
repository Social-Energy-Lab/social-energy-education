// On the hosted copy: who is signed in, with links to sign out and (for admins) to manage users,
// inside the top-right menu.
// The local `explore` has no sign-in service, so /auth/me is missing there and nothing is shown.
async function account() {
  const el = document.getElementById("account");
  if (!el) return;
  let me = null;
  try {
    const res = await fetch("auth/me", { cache: "no-store" });
    if (res.ok && (res.headers.get("Content-Type") || "").includes("json")) me = await res.json();
  } catch { /* local: no service */ }
  if (!me) return;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  // The menu at the top right carries the account: who is signed in, inviting and managing
  // researchers (admins), signing out.
  el.innerHTML = `<p class="muted small">Signed in as <b>${esc(me.name)}</b></p>` +
    (me.role === "admin" ? `<a href="auth/admin">Invite and manage researchers</a>` : "") +
    `<a href="auth/logout">Sign out</a><hr>`;
  const summary = document.getElementById("account-summary");
  if (summary) summary.textContent = `${me.name} ▾`;
  el.hidden = false;
}
account();
