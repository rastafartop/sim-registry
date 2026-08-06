import { supabase } from '../supabaseClient';

const EMAIL_DOMAIN = 'sim-reestr.internal';

/* ---------------------------------------------------------------- */
/* Auth                                                               */
/* ---------------------------------------------------------------- */

export async function signIn(username, pin) {
  const email = `${username}@${EMAIL_DOMAIN}`;
  const { data, error } = await supabase.auth.signInWithPassword({ email, password: pin });
  if (error) throw error;
  return data;
}

export async function signOut() {
  await supabase.auth.signOut();
}

export async function getSessionUser() {
  const { data } = await supabase.auth.getSession();
  return data?.session?.user || null;
}

/* ---------------------------------------------------------------- */
/* Reads (mapped to the camelCase shape the UI already expects)      */
/* ---------------------------------------------------------------- */

export async function fetchProfile(userId) {
  const { data, error } = await supabase.from('profiles').select('*').eq('id', userId).single();
  if (error) throw error;
  return data;
}

export async function fetchAllProfiles() {
  const { data, error } = await supabase.from('profiles').select('*').order('name');
  if (error) throw error;
  return data;
}

export async function fetchPositions() {
  const { data, error } = await supabase.from('positions').select('*');
  if (error) throw error;
  return data;
}

export async function fetchShifts() {
  const { data, error } = await supabase.from('shifts').select('*').order('opened_at', { ascending: false });
  if (error) throw error;
  return (data || []).map(mapShift);
}

export async function fetchMovements() {
  const { data, error } = await supabase.from('movements').select('*').order('ts', { ascending: false });
  if (error) throw error;
  return (data || []).map(mapMovement);
}

export async function fetchAudit() {
  const { data, error } = await supabase.from('audit_log').select('*').order('ts', { ascending: false });
  if (error) throw error;
  return (data || []).map(mapAudit);
}

function mapShift(s) {
  return {
    id: s.id,
    employeeId: s.employee_id,
    employeeName: s.employee_name,
    openedAt: s.opened_at,
    closedAt: s.closed_at,
    status: s.status,
    forcedBy: s.forced_by,
    forceReason: s.force_reason,
  };
}

function mapMovement(m) {
  return {
    id: m.id,
    ts: m.ts,
    shiftId: m.shift_id,
    employeeId: m.employee_id,
    employeeName: m.employee_name,
    brand: m.brand,
    category: m.category,
    qty: m.qty,
    signedQty: m.signed_qty,
    type: m.type,
    status: m.status,
    comment: m.comment,
    relatedId: m.related_id,
    cancelledBy: m.cancelled_by,
    cancelledAt: m.cancelled_at,
    cancelReason: m.cancel_reason,
  };
}

function mapAudit(a) {
  return {
    id: a.id,
    ts: a.ts,
    actor: a.actor,
    action: a.action,
    details: a.details,
    oldValue: a.old_value,
    newValue: a.new_value,
    reason: a.reason,
  };
}

/* ---------------------------------------------------------------- */
/* Mutations — все идут через RPC (сервер проверяет права и считает   */
/* атомарно), клиент никогда не пишет в таблицы напрямую              */
/* ---------------------------------------------------------------- */

async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message || String(error));
  return data;
}

export const openShiftRpc = () =>
  rpc('open_shift');

export const closeShiftRpc = (shiftId) =>
  rpc('close_shift', { p_shift_id: shiftId });

export const forceCloseShiftRpc = (shiftId, reason) =>
  rpc('force_close_shift', { p_shift_id: shiftId, p_reason: reason });

export const submitReportRpc = (brand, category, qty) =>
  rpc('submit_report', { p_brand: brand, p_category: category, p_qty: qty });

export const addReceiptRpc = (brand, category, qty) =>
  rpc('add_receipt', { p_brand: brand, p_category: category, p_qty: qty });

export const addCorrectionRpc = (brand, category, delta, reason) =>
  rpc('add_correction', { p_brand: brand, p_category: category, p_delta: delta, p_reason: reason });

export const updateThresholdRpc = (brand, category, value) =>
  rpc('update_threshold', { p_brand: brand, p_category: category, p_value: value });

export const cancelMovementRpc = (movementId, reason) =>
  rpc('cancel_movement', { p_movement_id: movementId, p_reason: reason });

export const toggleEmployeeActiveRpc = (userId) =>
  rpc('toggle_employee_active', { p_user_id: userId });

/* ---------------------------------------------------------------- */
/* Создание сотрудника — через Edge Function (нужен service_role,     */
/* его нет и не должно быть в браузере)                               */
/* ---------------------------------------------------------------- */

export async function createEmployee({ name, username, pin, role }) {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  const { data, error } = await supabase.functions.invoke('create-employee', {
    body: { name, username, pin, role },
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  if (error) throw new Error(error.message || String(error));
  if (data?.error) throw new Error(data.error);
  return data;
}

/* ---------------------------------------------------------------- */
/* Realtime — вызывает onChange при любом изменении в бизнес-таблицах */
/* ---------------------------------------------------------------- */

export function subscribeRealtime(onChange) {
  const channel = supabase
    .channel('sim-reestr-changes')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'positions' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'shifts' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'movements' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'audit_log' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, onChange)
    .subscribe();
  return () => supabase.removeChannel(channel);
}
