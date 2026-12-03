const form = document.getElementById("chat-form");
const queryInput = document.getElementById("query-input");
const submitBtn = document.getElementById("submit-btn");
const messagesEl = document.getElementById("chat-messages");
const errorEl = document.getElementById("error-msg");
let sessionId = null;

function appendMessage(role, text) {
  const msgEl = document.createElement("div");
  msgEl.className = `message message-${role}`;
  msgEl.textContent = text;
  messagesEl.appendChild(msgEl);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return msgEl;
}

function setError(message) {
  errorEl.textContent = message;
  errorEl.hidden = !message;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (submitBtn.disabled) {
    return;
  }
  setError("");
  const query = queryInput.value.trim();
  if (!query) {
    setError("Escribe una consulta antes de enviar.");
    return;
  }
  submitBtn.disabled = true;
  appendMessage("user", query);
  queryInput.value = "";
  const pendingEl = appendMessage("assistant", "...");
  const payload = sessionId ? { query, session_id: sessionId } : { query };
  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const detail = typeof data?.detail === "string" ? data.detail.trim() : "";
      throw new Error(detail || `Error ${res.status} al consultar.`);
    }
    if (typeof data?.output !== "string") {
      throw new Error("Respuesta inesperada del servicio.");
    }
    if (typeof data.session_id === "string" && data.session_id.trim()) {
      sessionId = data.session_id.trim();
    }
    pendingEl.textContent = data.output || "El asistente no devolvio contenido.";
    messagesEl.scrollTop = messagesEl.scrollHeight;
  } catch (err) {
    pendingEl.remove();
    setError(
      err instanceof TypeError
        ? "No se pudo conectar con el servicio."
        : err.message || "Ocurrio un error al consultar."
    );
  } finally {
    submitBtn.disabled = false;
  }
});
