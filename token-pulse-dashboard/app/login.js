const form = document.querySelector("#login-form");
const password = document.querySelector("#password");
const errorBox = document.querySelector("#login-error");
const submit = form.querySelector('button[type="submit"]');

function returnTarget() {
  const value = new URLSearchParams(location.search).get("returnTo");
  return value?.startsWith("/") && !value.startsWith("//") && !value.includes("\\") ? value : "/";
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  errorBox.hidden = true;
  submit.disabled = true;
  submit.textContent = "正在登录...";
  try {
    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: password.value, returnTo: returnTarget() }),
    });
    const body = await response.json();
    if (!response.ok || body.error) throw new Error(body.error?.message ?? "登录失败");
    location.replace(body.returnTo || "/");
  } catch (error) {
    errorBox.textContent = error instanceof Error ? error.message : "登录失败";
    errorBox.hidden = false;
    password.select();
  } finally {
    submit.disabled = false;
    submit.textContent = "登录";
  }
});
