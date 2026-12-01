import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";
import { test } from "node:test";
import pg from "pg";

const connection = process.env.PODMENA_RELEASE_TEST_PG_URL;
const url = connection ? new URL(connection) : null;
assert.ok(url?.protocol === "postgresql:" && url.hostname === "127.0.0.1" &&
  url.pathname === "/podmena_release_test" && !url.search && !url.hash,
  "Для запуска требуется отдельный пустой локальный PostgreSQL с БД podmena_release_test.");

const pool = new pg.Pool({ connectionString: connection, max: 8, application_name: "podmena-release-test" });
const migrations = new URL("../supabase/migrations/", import.meta.url);

async function rpc(sql, parameters) {
  const client = await pool.connect();
  try {
    await client.query("begin; set local role service_role;");
    const result = await client.query(sql, parameters);
    await client.query("commit");
    return result.rows;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

const shift = (token, action, input = {}) =>
  rpc("select public.podmena_shift_action($1,$2,$3) as result", [token, action, input]).then(rows => rows[0].result);
const social = (token, action, input = {}) =>
  rpc("select public.podmena_social_action($1,$2,$3) as result", [token, action, input]).then(rows => rows[0].result);
const saveProfile = (token, role, data, contact) =>
  rpc("select public.podmena_save_profile($1,$2,$3,$4) as saved", [token, role, data, contact]);
const readProfile = (token) =>
  rpc("select public.podmena_read_profiles($1) as result", [token]).then(rows => rows[0].result);

async function signin(telegramId) {
  const token = crypto.randomUUID().replaceAll("-", "").repeat(2);
  const loginHash = crypto.randomUUID().replaceAll("-", "").repeat(2);
  const [{ user_id }] = await rpc("select * from public.podmena_start_telegram_session($1,$2,$3)", [
    telegramId, loginHash, token
  ]);
  return { token, id: user_id };
}

async function waitForContenders() {
  for (let count = 0; count < 100; count++) {
    const { rows: [{ waiting }] } = await pool.query(`
      select count(*)::int as waiting from pg_stat_activity
      where datname=current_database() and application_name='podmena-release-test'
        and wait_event_type='Lock' and query like 'select public.podmena_shift_action%'
    `);
    if (waiting === 2) return;
    await wait(30);
  }
  assert.fail("Два независимых соединения не дождались блокировки смены.");
}

test("полный цикл смены, независимые транзакции и защитные инварианты", { timeout: 25_000 }, async (t) => {
  try {
    const { rows: [environment] } = await pool.query(`
      select not exists (select from pg_roles where rolname in ('anon','authenticated','service_role'))
        and not exists (select from pg_tables where schemaname='public')
        and to_regnamespace('podmena') is null as clean
    `);
    assert.ok(environment.clean, "Эта проверка запускается только в новой тестовой БД.");
    t.diagnostic("PostgreSQL " + (await pool.query("show server_version")).rows[0].server_version);
    await pool.query("create role anon; create role authenticated; create role service_role bypassrls;");
    for (const name of (await readdir(migrations)).filter(name => name.endsWith(".sql")).sort()) {
      await pool.query(await readFile(new URL(name, migrations), "utf8"));
    }

    const [manager, worker, other] = await Promise.all([signin(41000001), signin(41000002), signin(41000003)]);
    const person = { name: "Тестовый сотрудник", city: "Санкт-Петербург", district: "Центральный",
      platforms: ["ozon"], experience: "Без опыта", accepts_single_shifts: true,
      accepts_permanent_work: false, about: "Синтетический профиль" };
    await saveProfile(manager.token, "manager", { name: "Тестовый руководитель", city: "Санкт-Петербург",
      district: "Центральный", pickup_point: "Тестовая улица, 1", platform: "ozon", conditions: "Тест" }, null);
    for (const account of [worker, other]) await saveProfile(account.token, "worker", person, null);
    await saveProfile(manager.token, "worker", person, "fixture-not-a-phone");

    await t.test("две роли сохраняются после новой сессии, контакты изолированы", async () => {
      const loginAgain = await signin(41000001);
      assert.equal(loginAgain.id, manager.id);
      const own = await readProfile(loginAgain.token);
      assert.equal(own.worker.name, person.name);
      assert.equal(own.manager.name, "Тестовый руководитель");
      assert.equal(own.contacts.worker, "fixture-not-a-phone");
      assert.equal((await readProfile(other.token)).contacts, null);
    });

    const create = () => shift(manager.token, "create", {
      platform: "ozon", city: "Санкт-Петербург", district: "Центральный", pickup_point: "Тестовая улица, 1",
      date: "2099-12-31", start_time: "22:00", end_time: "08:00", time_zone: "Asia/Novosibirsk",
      pay_rubles: 2000, notes: "Тестовый сценарий", request_id: crypto.randomUUID()
    });
    const { id } = await create();
    await t.test("ночная смена хранится в UTC и переходит в следующий год", async () => {
      const { rows: [record] } = await pool.query("select starts_at,ends_at,time_zone from podmena.shifts where id=$1", [id]);
      assert.equal(record.starts_at.toISOString(), "2099-12-31T15:00:00.000Z");
      assert.equal(record.ends_at.toISOString(), "2100-01-01T01:00:00.000Z");
      assert.equal(record.time_zone, "Asia/Novosibirsk");
    });

    for (const account of [worker, other]) {
      const twice = await Promise.allSettled(Array.from({ length: 2 }, () =>
        shift(account.token, "apply", { shift_id: id })));
      assert.ok(twice.some(result => result.status === "fulfilled"));
      assert.ok(twice.every(result => result.status === "fulfilled" || result.reason.code === "PT409"));
    }
    const { rows: applications } = await pool.query("select id,worker_id from podmena.shift_applications where shift_id=$1", [id]);
    assert.equal(applications.length, 2);

    await t.test("два соединения конкурируют за одно назначение", async () => {
      const blocker = await pool.connect();
      let requests;
      try {
        await blocker.query("begin");
        await blocker.query("select id from podmena.shifts where id=$1 for update", [id]);
        requests = Promise.allSettled(applications.map(a =>
          shift(manager.token, "confirm", { shift_id: id, application_id: a.id })));
        await waitForContenders();
      } finally {
        await blocker.query("rollback");
        blocker.release();
      }
      const results = await requests;
      assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
      assert.equal(results.find(r => r.status === "rejected").reason.code, "PT409");
    });

    const { rows: [{ confirmed_application_id: assignment }] } = await pool.query(
      "select confirmed_application_id from podmena.shifts where id=$1", [id]
    );
    const winner = [worker, other].find(a => a.id === applications.find(b => b.id === assignment).worker_id);
    const outsider = winner === worker ? other : worker;

    await t.test("чат по смене изолирован, повтор сохраняет одно сообщение, блокировка действует", async () => {
      const { thread_id } = await social(manager.token, "shift_thread", { shift_id: id, application_id: assignment });
      await social(winner.token, "save_settings", { notifications_enabled: true });
      const request = { thread_id, request_id: crypto.randomUUID(), body: "<img src=x> Синтетическое сообщение" };
      const result = await Promise.all([social(manager.token, "send_message", request), social(manager.token, "send_message", request)]);
      assert.equal(result[0].message_id, result[1].message_id);
      const { rows: [{ count }] } = await pool.query(
        "select count(*)::int as count from podmena.notification_outbox where event_kind='chat_message' and recipient_id=$1", [winner.id]);
      assert.equal(count, 1);
      await assert.rejects(social(outsider.token, "messages", { thread_id }), { code: "PT404" });
      await social(winner.token, "block", { thread_id });
      await assert.rejects(social(manager.token, "send_message", { ...request, request_id: crypto.randomUUID() }), { code: "PT409" });
      const claims = await Promise.all([rpc("select * from public.podmena_claim_notifications($1)", [5]),
        rpc("select * from public.podmena_claim_notifications($1)", [5])]);
      const jobs = claims.flat();
      assert.ok(jobs.length > 0);
      assert.equal(new Set(jobs.map(job => job.id)).size, jobs.length);
    });

    await t.test("отзыв отклика, отказ, переоткрытие и отмена сохраняют стороны и статусы", async () => {
      const loserApplication = applications.find(a => a.worker_id === outsider.id).id;
      const withdrawal = { shift_id: id, application_id: loserApplication };
      await assert.rejects(shift(winner.token, "withdraw", withdrawal), { code: "PT404" });
      await shift(outsider.token, "withdraw", withdrawal);
      assert.equal((await shift(outsider.token, "withdraw", withdrawal)).replayed, true);
      assert.ok((await pool.query("select withdrawn_at from podmena.shift_applications where id=$1", [loserApplication])).rows[0].withdrawn_at);
      await assert.rejects(shift(outsider.token, "decline", { shift_id: id, application_id: assignment }), { code: "PT404" });
      await shift(winner.token, "decline", { shift_id: id, application_id: assignment, reason: "Синтетический отказ" });
      assert.equal((await pool.query("select status from podmena.shifts where id=$1", [id])).rows[0].status, "needs_replacement");
      await shift(manager.token, "reopen", { shift_id: id, application_id: assignment });
      assert.equal((await pool.query("select status from podmena.shifts where id=$1", [id])).rows[0].status, "open");
      await assert.rejects(shift(winner.token, "cancel", { shift_id: id }), { code: "PT404" });
      await shift(manager.token, "cancel", { shift_id: id, reason: "Синтетическая отмена" });
      assert.equal((await pool.query("select status from podmena.shifts where id=$1", [id])).rows[0].status, "cancelled");
    });

    await t.test("спор видят участники, актуальное предложение не завершает смену без подтверждения", async () => {
      const { id: disputed } = await create();
      await shift(worker.token, "apply", { shift_id: disputed });
      const { rows: [{ id: app }] } = await pool.query("select id from podmena.shift_applications where shift_id=$1", [disputed]);
      await shift(manager.token, "confirm", { shift_id: disputed, application_id: app });
      await assert.rejects(shift(manager.token, "request_completion", { shift_id: disputed }), { code: "PT409" });
      await assert.rejects(shift(worker.token, "review", { shift_id: disputed, stars: 5 }), { code: "PT409" });
      await pool.query("update podmena.shifts set starts_at=now()-interval '2 hours',ends_at=now()-interval '1 hour' where id=$1", [disputed]);
      await shift(manager.token, "request_completion", { shift_id: disputed });
      await shift(worker.token, "dispute_completion", { shift_id: disputed, reason: "Синтетическое уточнение" });
      const getCard = () => shift(worker.token, "outgoing").then(({ items }) => items.find(item => item.id === disputed));
      const round = (await getCard()).dispute_round_id;
      const reply = { shift_id: disputed, request_id: crypto.randomUUID(), round_id: round, message: "Первое предложение" };
      const repeated = await Promise.all([shift(manager.token, "reply_dispute", reply), shift(manager.token, "reply_dispute", reply)]);
      assert.equal(repeated.filter(value => value.replayed).length, 1);
      const staleOffer = (await getCard()).dispute_offer_id;
      await shift(manager.token, "reply_dispute", { ...reply, request_id: crypto.randomUUID(), message: "Обновлённое предложение" });
      const currentOffer = (await getCard()).dispute_offer_id;
      const accept = { shift_id: disputed, round_id: round, request_id: crypto.randomUUID() };
      await assert.rejects(shift(worker.token, "accept_dispute", { ...accept, offer_id: staleOffer }), { code: "PT409" });
      await assert.rejects(shift(other.token, "accept_dispute", { ...accept, offer_id: currentOffer }), { code: "PT404" });
      assert.ok(!(await shift(other.token, "outgoing")).items.some(item => item.id === disputed));
      await shift(worker.token, "accept_dispute", { ...accept, offer_id: currentOffer });
      assert.equal((await getCard()).status, "confirmed");
      await shift(worker.token, "confirm_completion", { shift_id: disputed });
      assert.equal((await getCard()).status, "completed");
      for (const account of [worker, manager]) {
        const review = { shift_id: disputed, stars: 5, comment: "Тестовый отзыв" };
        await shift(account.token, "review", review);
        await shift(account.token, "review", review);
      }
      const { rows: [{ count }] } = await pool.query(
        "select count(*)::int as count from podmena.shift_reviews where shift_id=$1", [disputed]);
      assert.equal(count, 2);
      assert.equal((await shift(worker.token, "reputation")).worker.review_count, 1);
    });
  } finally {
    await pool.end();
  }
});
