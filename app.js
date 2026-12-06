/* Virtual RP — виртуальный ролевой банк. Локальное демо, без бэкенда.
   НЕ реальные деньги / НЕ настоящие карты / НЕ банк / НЕ реальная безопасность.
   НЕ казино/ставки: игры НЕ берут монеты, начисляют виртуальный RP.
   Данные только в localStorage этого браузера. */
(function () {
  "use strict";

  var DB_KEY = "virtual_rp_db_v1";
  var SESSION_KEY = "virtual_rp_session_v1";
  var CUR = "RP";
  var DAILY_AMOUNT = 50;

  /* ---------------- утилиты ---------------- */
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function nowISO() { return new Date().toISOString(); }
  function dayKey() { return new Date().toISOString().slice(0, 10); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]; }); }
  function fmt(n) { if (n === Infinity) return "∞"; return (Math.round((Number(n) || 0) * 100) / 100).toLocaleString("ru-RU"); }
  function randInt(a, b) { return Math.floor(a + Math.random() * (b - a + 1)); }

  /* ---------------- хранилище ---------------- */
  function loadDB() { try { return JSON.parse(localStorage.getItem(DB_KEY)) || null; } catch (e) { return null; } }
  function saveDB(db) { localStorage.setItem(DB_KEY, JSON.stringify(db)); }
  function emptyDB() { return { users: [], cards: [], jobs: [], transactions: [] }; }
  function readSession() { try { return JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); } catch (e) { return null; } }
  function writeSession(s) { if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s)); else localStorage.removeItem(SESSION_KEY); }

  /* ---------------- пароли (локально; НЕ настоящая безопасность) ---------------- */
  function bufToHex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ("0" + b.toString(16)).slice(-2); }).join(""); }
  function randomSalt() { var a = new Uint8Array(16); (window.crypto || window.msCrypto).getRandomValues(a); return bufToHex(a.buffer); }
  function simpleHash(str) { var h = 5381; for (var i = 0; i < str.length; i++) { h = ((h << 5) + h) + str.charCodeAt(i); h = h >>> 0; } return "x" + h.toString(16); }
  function hashPassword(password, salt) {
    var subtle = window.crypto && window.crypto.subtle;
    var data = new TextEncoder().encode(salt + ":" + password);
    if (subtle) return subtle.digest("SHA-256", data).then(function (buf) { return bufToHex(buf); });
    return Promise.resolve(simpleHash(salt + ":" + password));
  }

  /* ---------------- виртуальные карты ---------------- */
  function genCardNumber() { function g4() { return String(randInt(1000, 9999)); } return "9999 " + g4() + " " + g4() + " " + g4(); }
  function newStats() { return { gamesPlayed: 0, wins: 0, earnedGames: 0, earnedTotal: 0, jobsCreated: 0, transfersSent: 0, transfersReceived: 0, dailyClaims: 0, lastDaily: null }; }

  /* ---------------- init + админ ---------------- */
  function ensureDB() {
    var db = loadDB() || emptyDB();
    if (!db.users) db.users = []; if (!db.cards) db.cards = []; if (!db.jobs) db.jobs = []; if (!db.transactions) db.transactions = [];
    return db;
  }
  function seedAdmin(db) {
    var admin = db.users.filter(function (u) { return u.username === "admin"; })[0];
    if (admin) {
      // миграция: у админа бесконечные деньги + статистика
      admin.isAdmin = true; if (!admin.stats) admin.stats = newStats();
      var ac = db.cards.filter(function (c) { return c.userId === admin.id; })[0];
      if (ac) { ac.infinite = true; if (typeof ac.balance !== "number") ac.balance = 1e15; }
      saveDB(db); return Promise.resolve();
    }
    var salt = randomSalt();
    // Админ-вход: admin / matvey123 (СЛАБЫЙ пароль, клиентская проверка, НЕ настоящая безопасность)
    return hashPassword("matvey123", salt).then(function (hash) {
      var user = { id: uid(), username: "admin", salt: salt, hash: hash, isAdmin: true, created: nowISO(), stats: newStats() };
      db.users.push(user);
      db.cards.push({ id: uid(), userId: user.id, holder: "ADMIN", number: genCardNumber(), balance: 1e15, infinite: true, created: nowISO() });
      saveDB(db);
    });
  }

  /* ---------------- пользователь ---------------- */
  function currentUser() { var s = readSession(); if (!s) return null; var db = ensureDB(); return db.users.filter(function (u) { return u.id === s.id; })[0] || null; }
  function myCards(user) { var db = ensureDB(); return db.cards.filter(function (c) { return c.userId === user.id; }); }
  function myCard(user) { return myCards(user)[0] || null; }
  function userCard(db, userId) { return db.cards.filter(function (c) { return c.userId === userId; })[0] || null; }
  function cardBalance(c) { return c && c.infinite ? Infinity : (c ? (Number(c.balance) || 0) : 0); }

  /* ---------------- начисление RP ---------------- */
  function awardRP(db, userId, amount, type, note, by) {
    amount = Math.round((Number(amount) || 0) * 100) / 100;
    var card = userCard(db, userId);
    if (!card) { card = { id: uid(), userId: userId, holder: "USER", number: genCardNumber(), balance: 0, created: nowISO() }; db.cards.push(card); }
    if (!card.infinite) card.balance = Math.round(((Number(card.balance) || 0) + amount) * 100) / 100;
    db.transactions.push({ id: uid(), cardId: card.id, type: type || "award", amount: amount, note: note || "", ts: nowISO(), by: by || "system" });
    var u = db.users.filter(function (x) { return x.id === userId; })[0];
    if (u) { if (!u.stats) u.stats = newStats(); u.stats.earnedTotal = Math.round((u.stats.earnedTotal + amount) * 100) / 100; }
    return amount;
  }

  /* ---------------- операции ---------------- */
  function register(username, password) {
    username = String(username || "").trim();
    if (username.length < 3) return Promise.reject(new Error("Имя пользователя минимум 3 символа."));
    if (String(password || "").length < 4) return Promise.reject(new Error("Пароль минимум 4 символа."));
    var db = ensureDB();
    if (username.toLowerCase() === "admin") return Promise.reject(new Error("Имя «admin» зарезервировано."));
    if (db.users.some(function (u) { return u.username.toLowerCase() === username.toLowerCase(); })) return Promise.reject(new Error("Такой пользователь уже есть."));
    var salt = randomSalt();
    return hashPassword(password, salt).then(function (hash) {
      var user = { id: uid(), username: username, salt: salt, hash: hash, isAdmin: false, created: nowISO(), stats: newStats() };
      db.users.push(user);
      db.cards.push({ id: uid(), userId: user.id, holder: username.toUpperCase(), number: genCardNumber(), balance: 0, created: nowISO() });
      saveDB(db); writeSession({ id: user.id, username: user.username }); return user;
    });
  }
  function login(username, password) {
    username = String(username || "").trim();
    var db = ensureDB();
    var user = db.users.filter(function (u) { return u.username.toLowerCase() === username.toLowerCase(); })[0];
    if (!user) return Promise.reject(new Error("Пользователь не найден."));
    return hashPassword(password, user.salt).then(function (hash) { if (hash !== user.hash) throw new Error("Неверный пароль."); writeSession({ id: user.id, username: user.username }); return user; });
  }
  function logout() { writeSession(null); }

  function topUpCard(cardId, amount, note) {
    amount = Number(amount); if (!isFinite(amount) || amount <= 0) return Promise.reject(new Error("Сумма пополнения должна быть больше 0."));
    var db = ensureDB(); var card = db.cards.filter(function (c) { return c.id === cardId; })[0];
    if (!card) return Promise.reject(new Error("Карта не найдена."));
    if (!card.infinite) card.balance = Math.round(((Number(card.balance) || 0) + amount) * 100) / 100;
    db.transactions.push({ id: uid(), cardId: card.id, type: "topup", amount: amount, note: note || "Пополнение (RP)", ts: nowISO(), by: (currentUser() || {}).username || "admin" });
    // earnedTotal владельца
    var u = db.users.filter(function (x) { return x.id === card.userId; })[0]; if (u) { if (!u.stats) u.stats = newStats(); u.stats.earnedTotal = Math.round((u.stats.earnedTotal + amount) * 100) / 100; }
    saveDB(db); return Promise.resolve(card);
  }

  function createJob(title, description, reward) {
    title = String(title || "").trim(); if (title.length < 2) return Promise.reject(new Error("Название работы минимум 2 символа."));
    reward = Number(reward); if (!isFinite(reward) || reward < 0) reward = 0;
    var db = ensureDB(); var me = currentUser();
    var job = { id: uid(), title: title, description: String(description || "").trim(), reward: Math.round(reward * 100) / 100, created: nowISO(), createdBy: me ? me.username : "?", createdById: me ? me.id : null };
    db.jobs.push(job); if (me) { if (!me.stats) me.stats = newStats(); me.stats.jobsCreated++; } saveDB(db); return Promise.resolve(job);
  }

  function claimDaily() {
    var db = ensureDB(); var me = currentUser(); if (!me) return Promise.reject(new Error("Нужно войти."));
    if (!me.stats) me.stats = newStats();
    if (me.stats.lastDaily === dayKey()) return Promise.reject(new Error("Сегодня уже получено. Возвращайтесь завтра."));
    awardRP(db, me.id, DAILY_AMOUNT, "daily", "Ежедневный бонус", me.username);
    me.stats.lastDaily = dayKey(); me.stats.dailyClaims++; saveDB(db); return Promise.resolve(DAILY_AMOUNT);
  }

  function transfer(toUsername, amount) {
    amount = Number(amount); if (!isFinite(amount) || amount <= 0) return Promise.reject(new Error("Сумма перевода должна быть больше 0."));
    var db = ensureDB(); var me = currentUser(); if (!me) return Promise.reject(new Error("Нужно войти."));
    var to = db.users.filter(function (u) { return u.username.toLowerCase() === String(toUsername || "").trim().toLowerCase(); })[0];
    if (!to) return Promise.reject(new Error("Получатель не найден."));
    if (to.id === me.id) return Promise.reject(new Error("Нельзя переводить самому себе."));
    var fromCard = userCard(db, me.id); var toCard = userCard(db, to.id);
    if (!fromCard) return Promise.reject(new Error("У вас нет карты."));
    if (!toCard) { toCard = { id: uid(), userId: to.id, holder: to.username.toUpperCase(), number: genCardNumber(), balance: 0, created: nowISO() }; db.cards.push(toCard); }
    if (!fromCard.infinite && cardBalance(fromCard) < amount) return Promise.reject(new Error("Недостаточно RP."));
    if (!fromCard.infinite) fromCard.balance = Math.round((fromCard.balance - amount) * 100) / 100;
    if (!toCard.infinite) toCard.balance = Math.round(((Number(toCard.balance) || 0) + amount) * 100) / 100;
    db.transactions.push({ id: uid(), cardId: fromCard.id, type: "transfer-out", amount: amount, note: "→ @" + to.username, ts: nowISO(), by: me.username });
    db.transactions.push({ id: uid(), cardId: toCard.id, type: "transfer-in", amount: amount, note: "← @" + me.username, ts: nowISO(), by: me.username });
    if (!me.stats) me.stats = newStats(); if (!to.stats) to.stats = newStats();
    me.stats.transfersSent++; to.stats.transfersReceived++; to.stats.earnedTotal = Math.round((to.stats.earnedTotal + amount) * 100) / 100;
    saveDB(db); return Promise.resolve(amount);
  }

  /* ---------------- игры (НЕ ставки; начисляют RP) ---------------- */
  function recordGame(userId, reward, won, gameName) {
    var db = ensureDB(); var u = db.users.filter(function (x) { return x.id === userId; })[0];
    if (u) { if (!u.stats) u.stats = newStats(); u.stats.gamesPlayed++; if (won) u.stats.wins++; }
    if (reward > 0) { awardRP(db, userId, reward, "game", gameName, "game"); if (u) u.stats.earnedGames = Math.round((u.stats.earnedGames + reward) * 100) / 100; }
    saveDB(db);
  }

  /* ---------------- топы ---------------- */
  function leaderboards() {
    var db = ensureDB();
    function rows(mapFn) {
      return db.users.map(function (u) {
        var card = userCard(db, u.id); var s = u.stats || newStats();
        return { username: u.username, isAdmin: !!u.isAdmin, value: mapFn(u, s, card) };
      }).sort(function (a, b) { return b.value - a.value; });
    }
    return {
      richest: db.users.map(function (u) { var c = userCard(db, u.id); return { username: u.username, isAdmin: !!u.isAdmin, value: cardBalance(c), infinite: !!(c && c.infinite) }; })
        .sort(function (a, b) { if (a.infinite && !b.infinite) return -1; if (!a.infinite && b.infinite) return 1; return b.value - a.value; }),
      earnedTotal: rows(function (u, s) { return s.earnedTotal || 0; }),
      earnedGames: rows(function (u, s) { return s.earnedGames || 0; }),
      gamesPlayed: rows(function (u, s) { return s.gamesPlayed || 0; }),
      wins: rows(function (u, s) { return s.wins || 0; }),
      jobsCreated: rows(function (u, s) { return s.jobsCreated || 0; }),
      transfers: rows(function (u, s) { return (s.transfersSent || 0) + (s.transfersReceived || 0); })
    };
  }

  /* ---------------- ачивки ---------------- */
  function badges(user) {
    var s = user.stats || newStats(); var out = [];
    var card = null; try { card = userCard(ensureDB(), user.id); } catch (e) {}
    if (user.isAdmin) out.push("🛡️ Админ");
    if ((cardBalance(card) || 0) >= 1000 || (card && card.infinite)) out.push("💰 Богач");
    if (s.gamesPlayed >= 5) out.push("🎮 Геймер");
    if (s.wins >= 3) out.push("🏆 Победитель");
    if (s.earnedGames >= 500) out.push("🪙 Копилка игр");
    if (s.jobsCreated >= 1) out.push("🧑‍💼 Работодатель");
    if (s.dailyClaims >= 3) out.push("📅 Постоянный");
    if ((s.transfersSent || 0) >= 1) out.push("🤝 Щедрый");
    if (out.length === 0) out.push("🌱 Новичок");
    return out;
  }

  /* ---------------- рендер ---------------- */
  function msg(target, text, kind) { if (!target) return; target.textContent = text || ""; target.className = "msg" + (kind ? " is-" + kind : ""); }

  function render() {
    var user = currentUser();
    var guestView = document.getElementById("guestView");
    var appView = document.getElementById("appView");
    var adminView = document.getElementById("adminView");
    var who = document.getElementById("who");
    if (!user) { guestView.hidden = false; appView.hidden = true; return; }
    guestView.hidden = true; appView.hidden = false;
    who.textContent = "@" + user.username + (user.isAdmin ? " · admin · ∞" : "");
    renderDashboard(user);
    adminView.hidden = !user.isAdmin;
    if (user.isAdmin) renderAdmin();
    renderLeaderboards();
  }

  function renderDashboard(user) {
    var db = ensureDB(); var cards = myCards(user);
    var host = document.getElementById("myCards");
    host.innerHTML = cards.length ? cards.map(function (c) {
      var bal = c.infinite ? "∞" : fmt(c.balance);
      return '<div class="vcard"><div class="chip"></div><div class="num">' + esc(c.number) + '</div>' +
        '<div class="row"><span>' + esc(c.holder) + '</span><span>' + CUR + (c.infinite ? ' · ∞' : '') + '</span></div>' +
        '<div class="row" style="margin-top:8px;"><span class="muted">Баланс</span><span class="bal">' + bal + ' ' + CUR + '</span></div></div>';
    }).join("") : '<p class="muted">У вас пока нет карт.</p>';

    // статистика + ачивки
    var s = user.stats || newStats();
    var statsHost = document.getElementById("myStats");
    if (statsHost) {
      statsHost.innerHTML =
        statBox(cardBalance(myCard(user)), "Баланс") +
        statBox(s.earnedTotal, "Всего заработано") +
        statBox(s.earnedGames, "В играх") +
        statBox(s.gamesPlayed, "Игр сыграно") +
        statBox(s.wins, "Побед") +
        statBox(s.jobsCreated, "Работ создано");
    }
    var badgesHost = document.getElementById("myBadges");
    if (badgesHost) badgesHost.innerHTML = badges(user).map(function (b) { return '<span class="chip gold">' + esc(b) + '</span>'; }).join(" ");

    // ежедневный бонус
    var dailyBtn = document.getElementById("dailyBtn");
    if (dailyBtn) { var claimed = (user.stats && user.stats.lastDaily === dayKey()); dailyBtn.disabled = claimed; dailyBtn.textContent = claimed ? "Сегодня уже получено ✓" : ("Получить +" + DAILY_AMOUNT + " " + CUR); }

    // операции
    var myCardIds = cards.map(function (c) { return c.id; });
    var myTx = db.transactions.filter(function (t) { return myCardIds.indexOf(t.cardId) !== -1; }).slice(-20).reverse();
    var txHost = document.getElementById("myTx"); txHost.innerHTML = myTx.length ? txTable(myTx) : '<p class="muted">Операций пока нет.</p>';

    renderJobs(user);
    renderTransferUsers(user);
  }
  function statBox(value, label) { return '<div class="card" style="padding:14px;"><div style="font-size:22px;font-weight:800;">' + esc(fmt(value)) + '</div><div class="dim">' + esc(label) + '</div></div>'; }

  function renderJobs(user) {
    var db = ensureDB(); var host = document.getElementById("jobsList");
    if (!db.jobs.length) { host.innerHTML = '<p class="muted">Работ пока нет.</p>'; return; }
    host.innerHTML = db.jobs.slice().reverse().map(function (j) {
      return '<div class="card" style="margin-bottom:10px;"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;"><b>' + esc(j.title) + '</b><span class="chip gold">+' + fmt(j.reward) + ' ' + CUR + '</span></div>' +
        (j.description ? '<p class="muted" style="font-size:14px;margin-top:6px;">' + esc(j.description) + '</p>' : '') + '<p class="dim" style="margin-top:6px;">создал @' + esc(j.createdBy) + '</p></div>';
    }).join("");
  }

  function renderTransferUsers(user) {
    var db = ensureDB(); var sel = document.getElementById("transferTo"); if (!sel) return;
    sel.innerHTML = db.users.filter(function (u) { return u.id !== user.id; }).map(function (u) { return '<option value="' + esc(u.username) + '">@' + esc(u.username) + '</option>'; }).join("");
  }

  function txTable(txs) {
    return '<div class="table-wrap"><table><thead><tr><th>Когда</th><th>Тип</th><th>Сумма</th><th>Карта</th><th>Кто</th><th>Заметка</th></tr></thead><tbody>' +
      txs.map(function (t) { return '<tr><td>' + esc(new Date(t.ts).toLocaleString("ru-RU")) + '</td><td>' + esc(t.type) + '</td><td>' + fmt(t.amount) + ' ' + CUR + '</td><td>' + esc(cardNumberById(t.cardId) || "") + '</td><td>' + esc(t.by) + '</td><td>' + esc(t.note) + '</td></tr>'; }).join("") + '</tbody></table></div>';
  }
  function cardNumberById(id) { var db = ensureDB(); var c = db.cards.filter(function (x) { return x.id === id; })[0]; return c ? c.number : ""; }

  /* ---------------- админ ---------------- */
  function renderAdmin() {
    var db = ensureDB();
    var sel = document.getElementById("topupCard");
    sel.innerHTML = db.cards.map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.number) + ' · ' + esc(c.holder) + ' · ' + (c.infinite ? "∞" : fmt(c.balance) + ' ' + CUR) + '</option>'; }).join("");
    var all = document.getElementById("allCards");
    var rows = db.cards.map(function (c) { var owner = db.users.filter(function (u) { return u.id === c.userId; })[0]; return '<tr><td>' + esc(c.number) + '</td><td>' + esc(c.holder) + '</td><td>' + esc(owner ? "@" + owner.username : "?") + '</td><td><b>' + (c.infinite ? "∞" : fmt(c.balance) + ' ' + CUR) + '</b></td></tr>'; }).join("");
    all.innerHTML = '<div class="table-wrap"><table><thead><tr><th>Карта</th><th>Держатель</th><th>Пользователь</th><th>Баланс</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
    var usersHost = document.getElementById("allUsers");
    usersHost.innerHTML = '<div class="table-wrap"><table><thead><tr><th>@username</th><th>Роль</th><th>Карт</th><th>Баланс</th></tr></thead><tbody>' +
      db.users.map(function (u) { var c = userCard(db, u.id); return '<tr><td>@' + esc(u.username) + '</td><td>' + (u.isAdmin ? 'admin' : 'user') + '</td><td>' + db.cards.filter(function (x) { return x.userId === u.id; }).length + '</td><td>' + (c && c.infinite ? "∞" : fmt(cardBalance(c)) + ' ' + CUR) + '</td></tr>'; }).join("") + '</tbody></table></div>';
    var txHost = document.getElementById("allTx"); var txs = db.transactions.slice().reverse();
    txHost.innerHTML = txs.length ? txTable(txs) : '<p class="muted">Операций пока нет.</p>';
  }

  /* ---------------- топы (рендер) ---------------- */
  function renderLeaderboards() {
    var host = document.getElementById("leaderboards"); if (!host) return;
    var lb = leaderboards();
    function table(title, rows, unit) {
      var body = rows.length ? rows.slice(0, 10).map(function (r, i) {
        var val = (r.infinite ? "∞" : fmt(r.value)) + (unit ? " " + unit : "");
        return '<tr><td>' + (i + 1) + '</td><td>@' + esc(r.username) + (r.isAdmin ? ' <span class="chip">admin</span>' : '') + '</td><td><b>' + val + '</b></td></tr>';
      }).join("") : '<tr><td colspan="3" class="muted">пока пусто</td></tr>';
      return '<article class="card"><h3 style="margin-bottom:10px;">' + esc(title) + '</h3><div class="table-wrap"><table><thead><tr><th>#</th><th>Кто</th><th>Значение</th></tr></thead><tbody>' + body + '</tbody></table></div></article>';
    }
    host.innerHTML =
      table("🏆 Самые богатые", lb.richest, CUR) +
      table("💸 Больше всего заработано", lb.earnedTotal, CUR) +
      table("🎮 Больше всего заработано в играх", lb.earnedGames, CUR) +
      table("🕹️ Больше всего игр сыграно", lb.gamesPlayed, "") +
      table("🥇 Больше всего побед", lb.wins, "") +
      table("🧑‍💼 Больше всего работ создано", lb.jobsCreated, "") +
      table("🤝 Больше всего переводов", lb.transfers, "");
  }

  /* ---------------- ИГРЫ (НЕ ставки; начисляют RP) ---------------- */
  var CLICK_TARGET = 20, CLICK_REWARD = 25;
  var GUESS_REWARD = 50;
  var MATH_REWARD = 15;

  function bindGames() {
    // ---- Кликер ----
    var clickBtn = document.getElementById("gameClickBtn");
    var clickCount = document.getElementById("gameClickCount");
    var clickState = { count: 0, active: false };
    if (clickBtn) {
      clickBtn.addEventListener("click", function () {
        var me = currentUser(); if (!me) return;
        if (!clickState.active) { clickState.active = true; clickState.count = 0; }
        clickState.count++;
        if (clickCount) clickCount.textContent = clickState.count + " / " + CLICK_TARGET;
        if (clickState.count >= CLICK_TARGET) {
          clickState.active = false; clickState.count = 0;
          if (clickCount) clickCount.textContent = "0 / " + CLICK_TARGET;
          recordGame(me.id, CLICK_REWARD, true, "Кликер");
          flash("gameClickMsg", "🎉 +" + CLICK_REWARD + " " + CUR + "!", "success");
          render();
        }
      });
    }

    // ---- Угадай число ----
    var guessForm = document.getElementById("guessForm");
    var guessSecret = { value: randInt(1, 100), tries: 0 };
    if (guessForm) {
      guessForm.addEventListener("submit", function (e) {
        e.preventDefault(); var me = currentUser(); if (!me) return;
        var input = document.getElementById("guessInput");
        var n = parseInt(input.value, 10);
        if (isNaN(n)) return;
        guessSecret.tries++;
        if (n === guessSecret.value) {
          recordGame(me.id, GUESS_REWARD, true, "Угадай число");
          flash("guessMsg", "🎉 Угадал за " + guessSecret.tries + " попыт. +" + GUESS_REWARD + " " + CUR + "! Новое число загадано.", "success");
          guessSecret.value = randInt(1, 100); guessSecret.tries = 0; input.value = ""; render();
        } else {
          // защита от проигрыша: монеты не списываются; это не ставка
          // учитываем сыгранную попытку без награды как «игру» только при победе; попытки не штрафуются
          flash("guessMsg", n < guessSecret.value ? "Больше 🔼" : "Меньше 🔽", "");
        }
      });
    }

    // ---- Быстрая математика ----
    var mathForm = document.getElementById("mathForm");
    var mathProblem = document.getElementById("mathProblem");
    var math = { a: 0, b: 0, op: "+", answer: 0 };
    function newMath() {
      math.a = randInt(1, 20); math.b = randInt(1, 20);
      var ops = ["+", "-", "×"]; math.op = ops[randInt(0, 2)];
      if (math.op === "+") math.answer = math.a + math.b;
      else if (math.op === "-") math.answer = math.a - math.b;
      else math.answer = math.a * math.b;
      if (mathProblem) mathProblem.textContent = math.a + " " + math.op + " " + math.b + " = ?";
    }
    newMath();
    if (mathForm) {
      mathForm.addEventListener("submit", function (e) {
        e.preventDefault(); var me = currentUser(); if (!me) return;
        var input = document.getElementById("mathInput");
        var n = parseInt(input.value, 10);
        if (n === math.answer) { recordGame(me.id, MATH_REWARD, true, "Быстрая математика"); flash("mathMsg", "✅ +" + MATH_REWARD + " " + CUR, "success"); render(); }
        else { flash("mathMsg", "❌ Неверно, монеты не списываются. Ответ был " + math.answer, "error"); }
        input.value = ""; newMath();
      });
    }
  }

  function flash(id, text, kind) { var elx = document.getElementById(id); if (elx) { elx.textContent = text; elx.className = "msg" + (kind ? " is-" + kind : ""); } }

  /* ---------------- события ---------------- */
  function bind() {
    var regForm = document.getElementById("regForm");
    var loginForm = document.getElementById("loginForm");

    regForm.addEventListener("submit", function (e) {
      e.preventDefault(); msg(document.getElementById("regMsg"), "");
      register(regForm.username.value, regForm.password.value).then(function () { msg(document.getElementById("regMsg"), "Аккаунт создан, вы вошли.", "success"); regForm.reset(); render(); }).catch(function (err) { msg(document.getElementById("regMsg"), err.message, "error"); });
    });
    loginForm.addEventListener("submit", function (e) {
      e.preventDefault(); msg(document.getElementById("loginMsg"), "");
      login(loginForm.username.value, loginForm.password.value).then(function () { msg(document.getElementById("loginMsg"), "Вы вошли.", "success"); loginForm.reset(); render(); }).catch(function (err) { msg(document.getElementById("loginMsg"), err.message, "error"); });
    });

    document.getElementById("logoutBtn").addEventListener("click", function () { logout(); render(); });

    // ежедневный бонус
    var dailyBtn = document.getElementById("dailyBtn");
    if (dailyBtn) dailyBtn.addEventListener("click", function () { claimDaily().then(function () { render(); }).catch(function (err) { alert(err.message); }); });

    // перевод
    var transferForm = document.getElementById("transferForm");
    if (transferForm) transferForm.addEventListener("submit", function (e) {
      e.preventDefault();
      transfer(document.getElementById("transferTo").value, document.getElementById("transferAmount").value)
        .then(function () { document.getElementById("transferAmount").value = ""; render(); }).catch(function (err) { alert(err.message); });
    });

    // админ: пополнение
    document.getElementById("topupForm").addEventListener("submit", function (e) {
      e.preventDefault();
      topUpCard(document.getElementById("topupCard").value, document.getElementById("topupAmount").value, document.getElementById("topupNote").value)
        .then(function () { document.getElementById("topupAmount").value = ""; document.getElementById("topupNote").value = ""; render(); }).catch(function (err) { alert(err.message); });
    });

    // создать работу
    var jobForm = document.getElementById("jobForm");
    jobForm.addEventListener("submit", function (e) { e.preventDefault(); createJob(jobForm.title.value, jobForm.description.value, jobForm.reward.value).then(function () { jobForm.reset(); render(); }).catch(function (err) { alert(err.message); }); });

    bindGames();
  }

  /* ---------------- старт ---------------- */
  function init() { var db = ensureDB(); seedAdmin(db).then(function () { render(); }); bind(); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
