// Edge Function: create-employee
// Создаёт нового сотрудника: auth.users (email = username@sim-reestr.internal,
// пароль = PIN) + запись в public.profiles. Требует service_role, поэтому
// не может выполняться из браузера напрямую — только через эту функцию.
// Вызывающий должен быть аутентифицирован и иметь role = 'admin'.

import { serve } from "https://deno.land/std@0.192.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const EMAIL_DOMAIN = "sim-reestr.internal";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    const jwt = authHeader.replace("Bearer ", "");
    if (!jwt) return json({ error: "Не авторизован" }, 401);

    // Проверяем, кто вызывает (используя JWT вызывающего)
    const userClient = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser(jwt);
    if (userErr || !userData?.user) return json({ error: "Не авторизован" }, 401);

    // Клиент с service_role для проверки прав и записи
    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

    const { data: callerProfile, error: callerErr } = await admin
      .from("profiles")
      .select("role, name")
      .eq("id", userData.user.id)
      .single();
    if (callerErr || !callerProfile || callerProfile.role !== "admin") {
      return json({ error: "Требуются права администратора" }, 403);
    }

    const body = await req.json().catch(() => ({}));
    const { name, username, pin, role } = body as {
      name?: string; username?: string; pin?: string; role?: string;
    };

    if (!name || !username || !/^[a-zA-Z0-9_.]{2,32}$/.test(username) || !/^\d{4,6}$/.test(pin || "")) {
      return json({ error: "Заполните имя, логин (латиница/цифры) и PIN (4-6 цифр)." }, 400);
    }

    const { data: existing } = await admin
      .from("profiles")
      .select("id")
      .eq("username", username)
      .maybeSingle();
    if (existing) return json({ error: "Такой логин уже занят." }, 400);

    const email = `${username}@${EMAIL_DOMAIN}`;
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email,
      password: pin,
      email_confirm: true,
    });
    if (createErr || !created?.user) {
      return json({ error: createErr?.message || "Не удалось создать пользователя (проверьте минимальную длину пароля в настройках Auth)." }, 400);
    }

    const finalRole = role === "admin" ? "admin" : "employee";
    const { error: profileErr } = await admin.from("profiles").insert({
      id: created.user.id,
      name,
      username,
      role: finalRole,
      active: true,
    });
    if (profileErr) {
      // откатываем созданного auth-пользователя, если профиль не записался
      await admin.auth.admin.deleteUser(created.user.id);
      return json({ error: profileErr.message }, 400);
    }

    await admin.from("audit_log").insert({
      actor: callerProfile.name,
      action: "Создан сотрудник",
      details: `${name} (${finalRole === "admin" ? "администратор" : "сотрудник"})`,
    });

    return json({ ok: true });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
