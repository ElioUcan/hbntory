const TOKEN_KEY = "hb_token";
let token = sessionStorage.getItem(TOKEN_KEY) || "";
let me = null;
let branches = [];
const products = new Map();

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
};
const showMsg = (text) => { $("msg").textContent = text; $("msg").classList.toggle("hidden", !text); };
const showView = (name) => {
  for (const v of ["login", "common", "admin"]) $(`${v}-view`).classList.toggle("hidden", name !== v);
  $("user-bar").classList.toggle("hidden", name === "login");
};
const run = async (fn) => { showMsg(""); try { await fn(); } catch (err) { showMsg(err.message); } };
const onSubmit = (id, fn) => { $(id).onsubmit = (e) => { e.preventDefault(); run(() => fn(e)); }; };
const mkBtn = (text, fn, disabled = false) =>
  el("button", { type: "button", textContent: text, disabled, onclick: () => run(fn) });
const setRows = (id, rows) => $(id).replaceChildren(...rows.map((vals) =>
  el("tr", {}, ...vals.map((v) => (v instanceof Node ? el("td", {}, v) : el("td", { textContent: String(v) }))))
));

async function api(url, { json, headers: h, ...rest } = {}) {
  const headers = new Headers(h || {});
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (json !== undefined) { headers.set("Content-Type", "application/json"); rest.body = JSON.stringify(json); }
  const res = await fetch(url, { ...rest, headers });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && token && !url.startsWith("/auth/login")) logout();
    throw new Error(typeof data?.detail === "string" ? data.detail : `Error ${res.status}`);
  }
  return data;
}

function logout(message = "") {
  token = ""; me = null;
  sessionStorage.removeItem(TOKEN_KEY);
  $("stock-result").textContent = "";
  showView("login");
  showMsg(message);
}

const fillBranches = (sel, selectedId = null) => sel.replaceChildren(...branches.map((b) => el("option", {
  value: String(b.branch_id), textContent: `${b.name} (${b.location})`, selected: selectedId === b.branch_id,
})));

async function loadProducts(q = "") {
  const qs = new URLSearchParams({ limit: "100" });
  if (q.trim()) qs.set("q", q.trim());
  const data = await api(`/products?${qs}`);
  $("product-select").replaceChildren(...(data.results || []).map((p) => {
    products.set(p.id, p);
    return el("option", { value: String(p.id), textContent: `#${p.id} | ${p.sku} - ${p.name} ($${p.unit_price})` });
  }));
}

async function loadStock() {
  const rows = await api("/stock?in_stock_only=true");
  const missing = [...new Set(rows.map((r) => r.product_id))].filter((id) => !products.has(id));
  await Promise.all(missing.map((id) => api(`/products/${id}`).then((p) => products.set(p.id, p)).catch(() => null)));
  setRows("stock-body", rows.map((r) => {
    const p = products.get(r.product_id);
    return [r.product_id, p?.sku || "-", p?.name || `#${r.product_id}`, r.quantity];
  }));
}

async function loadUsers() {
  const users = await api("/users");
  setRows("users-body", users.map((u) => {
    const b = branches.find((x) => x.branch_id === u.branch_id);
    let act = "Admin";
    if (!me || u.user_id !== me.user_id) {
      const bSel = el("select");
      fillBranches(bSel, u.branch_id);
      const pIn = el("input", { type: "password", placeholder: "Nueva clave", size: 10 });
      const actUser = (method, getJson, msg, after) => async () => {
        await api(`/users/${u.user_id}`, getJson ? { method, json: getJson() } : { method });
        showMsg(msg);
        await after();
      };
      act = el("div", { className: "row" },
        bSel, mkBtn("Cambiar sucursal", actUser("PATCH", () => ({ branch_id: Number(bSel.value) }), `Sucursal actualizada para ${u.username}`, loadUsers)),
        pIn, mkBtn("Cambiar clave", actUser("PATCH", () => ({ password: pIn.value }), `Contrasena actualizada para ${u.username}`, () => { pIn.value = ""; })),
        mkBtn("Eliminar", actUser("DELETE", null, `Usuario ${u.username} eliminado (soft-delete)`, loadUsers), u.status === "deleted")
      );
    }
    return [u.user_id, u.username, b ? b.name : "-", u.status, act];
  }));
}

async function initSession() {
  if (!token) return showView("login");
  try {
    me = await api("/auth/me");
    const bText = me.branch ? ` | Sucursal: ${me.branch.name} (${me.branch.location})` : "";
    $("user-info").textContent = `${me.username} (${me.role_name})${bText}`;
    if (me.role_name === "admin") {
      showView("admin");
      branches = await api("/branches");
      fillBranches($("new-branch"));
      await loadUsers();
    } else {
      showView("common");
      $("branch-title").textContent = me.branch
        ? `Sucursal asignada: #${me.branch.branch_id} ${me.branch.name} (${me.branch.location})`
        : `Sucursal #${me.branch_id}`;
      await loadProducts().catch((e) => showMsg(e.message));
      await loadStock();
    }
  } catch (e) { logout(e.message); }
}

onSubmit("login-form", async () => {
  const body = new URLSearchParams({ username: $("login-user").value.trim(), password: $("login-pass").value });
  token = (await api("/auth/login", { method: "POST", body })).access_token;
  sessionStorage.setItem(TOKEN_KEY, token);
  await initSession();
});
$("logout-btn").onclick = () => logout();
$("product-select").onchange = () => { $("stock-result").textContent = ""; };
onSubmit("search-form", () => loadProducts($("search-q").value));
$("check-btn").onclick = async () => {
  showMsg("");
  const pid = Number($("product-select").value);
  if (!pid) return;
  try { $("stock-result").textContent = `Disponible: ${(await api(`/stock/${pid}`)).quantity} unidades`; }
  catch (err) { $("stock-result").textContent = err.message === "Stock item not found" ? "Disponible: 0 unidades" : err.message; }
};
onSubmit("stock-form", async () => {
  const s = await api("/stock", { method: "POST", json: { product_id: Number($("product-select").value), quantity: Number($("stock-qty").value), operation: $("stock-op").value } });
  $("stock-result").textContent = `Disponible: ${s.quantity} unidades`;
  showMsg(`Stock actualizado: ${s.quantity} unidades`);
  await loadStock();
});
onSubmit("create-user-form", async (e) => {
  const u = await api("/users", { method: "POST", json: { username: $("new-user").value.trim(), password: $("new-pass").value, branch_id: Number($("new-branch").value) } });
  e.target.reset();
  showMsg(`Usuario ${u.username} creado`);
  await loadUsers();
});
initSession();
