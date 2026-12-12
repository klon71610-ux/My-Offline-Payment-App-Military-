"use strict";

(() => {
  const $ = id => document.getElementById(id);
  let supabase = null;
  let isSignUp = false;

  function message(text, isError = false) {
    const el = $("authMessage");
    el.textContent = text || "";
    el.classList.toggle("error", Boolean(isError));
  }

  function setMode(signUp) {
    isSignUp = signUp;
    $("authTitle").textContent = signUp ? "СТВОРЕННЯ АКАУНТА" : "ВХІД ДО СИСТЕМИ";
    $("authSubtitle").textContent = signUp
      ? "Вкажіть ім’я або позивний, email та пароль."
      : "Увійдіть за допомогою email і пароля.";
    $("authDisplayName").classList.toggle("screen-hidden", !signUp);
    $("displayNameLabel").classList.toggle("screen-hidden", !signUp);
    $("authDisplayName").required = signUp;
    $("authPassword").autocomplete = signUp ? "new-password" : "current-password";
    $("authSubmit").textContent = signUp ? "ЗАРЕЄСТРУВАТИСЯ" : "УВІЙТИ";
    $("authModeToggle").textContent = signUp ? "Уже є акаунт? Увійти" : "Створити акаунт";
    message("");
  }

  function showApp(user) {
    $("authScreen").classList.add("screen-hidden");
    $("appContent").classList.remove("screen-hidden");
    const displayName = user.user_metadata?.display_name || user.email || "КОРИСТУВАЧ";
    $("brandDisplayName").textContent = displayName;
    $("profileDisplayName").value = user.user_metadata?.display_name || "";
    $("profileEmail").value = user.email || "";
    document.dispatchEvent(new CustomEvent("payment-auth-ready", { detail: { user } }));
  }

  function showAuth() {
    $("appContent").classList.add("screen-hidden");
    $("authScreen").classList.remove("screen-hidden");
  }

  async function init() {
    const config = window.SUPABASE_CONFIG;
    if (!window.supabase || !config?.url || !config?.publishableKey) {
      showAuth();
      message("Не налаштовано підключення Supabase. Перевірте supabase-config.js.", true);
      $("authSubmit").disabled = true;
      return;
    }

    try {
      supabase = window.supabase.createClient(config.url, config.publishableKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true
        }
      });
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;
      if (data.session?.user) showApp(data.session.user);
      else showAuth();
    } catch (error) {
      showAuth();
      message(error.message || "Не вдалося перевірити сесію.", true);
    }

    supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user) showApp(session.user);
      else showAuth();
    });
  }

  $("authModeToggle").addEventListener("click", () => setMode(!isSignUp));

  $("loginForm").addEventListener("submit", async event => {
    event.preventDefault();
    if (!supabase) return;
    const email = $("authEmail").value.trim();
    const password = $("authPassword").value;
    const displayName = $("authDisplayName").value.trim();
    if (isSignUp && !displayName) return message("Введіть ім’я або позивний.", true);

    const button = $("authSubmit");
    button.disabled = true;
    message(isSignUp ? "Створюємо акаунт…" : "Виконуємо вхід…");

    try {
      if (isSignUp) {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: { data: { display_name: displayName } }
        });
        if (error) throw error;
        if (data.session?.user) {
          showApp(data.session.user);
        } else {
          message("Акаунт створено. Перевірте пошту та підтвердьте email, після чого увійдіть.");
          setMode(false);
          $("authEmail").value = email;
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      }
    } catch (error) {
      message(error.message || "Помилка авторизації.", true);
    } finally {
      button.disabled = false;
    }
  });

  $("forgotPassword").addEventListener("click", async () => {
    if (!supabase) return;
    const email = $("authEmail").value.trim();
    if (!email) return message("Спочатку введіть email.", true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: window.location.href.split("#")[0]
      });
      if (error) throw error;
      message("Посилання для відновлення пароля надіслано, якщо адреса зареєстрована.");
    } catch (error) {
      message(error.message || "Не вдалося надіслати лист.", true);
    }
  });

  $("signOutButton").addEventListener("click", async () => {
    if (!supabase) return;
    const button = $("signOutButton");
    button.disabled = true;
    const { error } = await supabase.auth.signOut();
    button.disabled = false;
    if (error) alert(error.message);
    else closeProfile();
  });

  function profileMessage(text, isError = false) {
    const el = $("profileMessage");
    el.textContent = text || "";
    el.classList.toggle("error", Boolean(isError));
  }

  function openProfile() {
    if (!supabase) return;
    profileMessage("");
    $("profileModal").classList.remove("screen-hidden");
    $("profileNewPassword").value = "";
    $("profileConfirmPassword").value = "";
  }

  function closeProfile() {
    $("profileModal").classList.add("screen-hidden");
    profileMessage("");
  }

  $("profileButton").addEventListener("click", openProfile);
  $("closeProfile").addEventListener("click", closeProfile);
  $("profileModal").addEventListener("click", event => {
    if (event.target === $("profileModal")) closeProfile();
  });

  $("profileNameForm").addEventListener("submit", async event => {
    event.preventDefault();
    if (!supabase) return;
    const displayName = $("profileDisplayName").value.trim();
    if (!displayName) return profileMessage("Введіть ім’я або позивний.", true);
    const button = $("saveProfileName");
    button.disabled = true;
    profileMessage("Зберігаємо зміни…");
    try {
      const { data, error } = await supabase.auth.updateUser({
        data: { display_name: displayName }
      });
      if (error) throw error;

      // Keep the public profile row and Auth metadata in sync.
      const { error: profileError } = await supabase
        .from("profiles")
        .upsert({
          id: data.user.id,
          display_name: displayName,
          updated_at: new Date().toISOString()
        }, { onConflict: "id" });
      if (profileError) {
        throw new Error("Ім’я оновлено в акаунті, але не вдалося оновити таблицю profiles: " + profileError.message);
      }

      $("profileDisplayName").value = data.user.user_metadata?.display_name || displayName;
      $("brandDisplayName").textContent = data.user.user_metadata?.display_name || displayName;
      profileMessage("Ім’я / позивний успішно оновлено.");
    } catch (error) {
      profileMessage(error.message || "Не вдалося оновити ім’я.", true);
    } finally {
      button.disabled = false;
    }
  });

  $("profilePasswordForm").addEventListener("submit", async event => {
    event.preventDefault();
    if (!supabase) return;
    const password = $("profileNewPassword").value;
    const confirmation = $("profileConfirmPassword").value;
    if (password.length < 6) return profileMessage("Пароль має містити щонайменше 6 символів.", true);
    if (password !== confirmation) return profileMessage("Паролі не збігаються.", true);
    const button = $("saveNewPassword");
    button.disabled = true;
    profileMessage("Оновлюємо пароль…");
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      $("profileNewPassword").value = "";
      $("profileConfirmPassword").value = "";
      profileMessage("Пароль успішно змінено.");
    } catch (error) {
      profileMessage(error.message || "Не вдалося змінити пароль.", true);
    } finally {
      button.disabled = false;
    }
  });

  window.PAYMENT_AUTH = {
    getClient: () => supabase,
    getUser: async () => {
      if (!supabase) return null;
      const { data } = await supabase.auth.getUser();
      return data.user || null;
    }
  };

  setMode(false);
  document.addEventListener("DOMContentLoaded", init);
})();
