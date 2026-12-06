/* Virtual RP — виртуальный RP-банк. Локальное демо, без бэкенда.
   НЕ реальные деньги / НЕ настоящие карты / НЕ банк / НЕ реальная безопасность.
   Данные хранятся только в localStorage этого браузера. */
(function () {
  "use strict";

  var DB_KEY = "virtual_rp_db_v1";
  var SESSION_KEY = "virtual_rp_session_v1";
  var CUR = "RP"; // виртуальная валюта

  /* ---------------- утилиты ---------------- */
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function nowISO() { return new Date().toISOString(); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]; }); }
  function fmt(n) { return (Math.round((Number(n) || 0) * 100) / 100).toLocaleString("ru-RU"); }

  /* ---------------- хранилище ---------------- */
  function loadDB() { try { return JSON.parse(localStorage.getItem(DB_KEY)) || null; } catch (e) { return null; } }
  function saveDB(db) { localStorage.setItem(DB_KEY, JSON.stringify(db)); }
  function emptyDB() { return { users: [], cards: [], jobs: [], transactions: [] }; }
  function readSession() { try { return JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); } catch (e) { return null; } }
  function writeSession(s) { if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s)); else localStorage.removeItem(SESSION_KEY); }

  /* ---------------- пароли (только локально; НЕ настоящая безопасность) ---------------- */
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
  function genCardNumber() {
    function g4() { return String(Math.floor(1000 + Math.random() * 9000)); }
    return "9999 " + g4() + " " + g4() + " " + g4(); // явно виртуальный номер, не реальный
  }

  /* ---------------- инициализация + админ ---------------- */
  function ensureDB() {
    var db = loadDB() || emptyDB();
    if (!db.users) db.users = []; if (!db.cards) db.cards = []; if (!db.jobs) db.jobs = []; if (!db.transactions) db.transactions = [];
    return db;
  }

  function seedAdmin(db) {
    // Админ-вход: admin / matvey123 (СЛАБЫЙ ПАРОЛЬ, клиентская проверка, НЕ настоящая безопасность)
    var admin = db.users.filter(function (u) { return u.username === "admin"; })[0];
    var salt = randomSalt();
    var p = hashPassword("matvey123", salt).then(function (hash) {
      if (!admin) {
        admin = { id: uid(), username: "admin", salt: salt, hash: hash, isAdmin: true, created: nowISO() };
        db.users.push(admin);
        db.cards.push({ id: uid(), userId: admin.id, holder: "ADMIN", number: genCardNumber(), balance: 0, created: nowISO() });
        saveDB(db);
      }
    });
    return p;
  }

  /* ---------------- текущий пользователь ---------------- */
  function currentUser() {
    var s = readSession(); if (!s) return null;
    var db = ensureDB();
    return db.users.filter(function (u) { return u.id === s.id; })[0] || null;
  }
  function myCards(user) { var db = ensureDB(); return db.cards.filter(function (c) { return c.userId === user.id; }); }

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
      var user = { id: uid(), username: username, salt: salt, hash: hash, isAdmin: false, created: nowISO() };
      db.users.push(user);
      var card = { id: uid(), userId: user.id, holder: username.toUpperCase(), number: genCardNumber(), balance: 0, created: nowISO() };
      db.cards.push(card);
      saveDB(db);
      writeSession({ id: user.id, username: user.username });
      return user;
    });
  }

  function login(username, password) {
    username = String(username || "").trim();
    var db = ensureDB();
    var user = db.users.filter(function (u) { return u.username.toLowerCase() === username.toLowerCase(); })[0];
    if (!user) return Promise.reject(new Error("Пользователь не найден."));
    return hashPassword(password, user.salt).then(function (hash) {
      if (hash !== user.hash) throw new Error("Неверный пароль.");
      writeSession({ id: user.id, username: user.username });
      return user;
    });
  }

  function logout() { writeSession(null); }

  function topUpCard(cardId, amount, note) {
    amount = Number(amount);
    if (!isFinite(amount) || amount <= 0) return Promise.reject(new Error("Сумма пополнения должна быть больше 0."));
    var db = ensureDB();
    var card = db.cards.filter(function (c) { return c.id === cardId; })[0];
    if (!card) return Promise.reject(new Error("Карта не найдена."));
    card.balance = Math.round((card.balance + amount) * 100) / 100;
    db.transactions.push({ id: uid(), cardId: card.id, type: "topup", amount: amount, note: note || "Пополнение (RP)", ts: nowISO(), by: (currentUser() || {}).username || "admin" });
    saveDB(db);
    return Promise.resolve(card);
  }

  function createJob(title, description, reward) {
    title = String(title || "").trim();
    if (title.length < 2) return Promise.reject(new Error("Название работы минимум 2 символа."));
    reward = Number(reward); if (!isFinite(reward) || reward < 0) reward = 0;
    var db = ensureDB();
    var job = { id: uid(), title: title, description: String(description || "").trim(), reward: Math.round(reward * 100) / 100, created: nowISO(), createdBy: (currentUser() || {}).username || "?" };
    db.jobs.push(job); saveDB(db);
    return Promise.resolve(job);
  }

  /* ---------------- рендер ---------------- */
  var el = {
    guest: null, app: null, admin: null
  };

  function msg(target, text, kind) { if (!target) return; target.textContent = text || ""; target.className = "msg" + (kind ? " is-" + kind : ""); }

  function render() {
    var user = currentUser();
    var guestView = document.getElementById("guestView");
    var appView = document.getElementById("appView");
    var adminView = document.getElementById("adminView");
    var who = document.getElementById("who");

    if (!user) {
      guestView.hidden = false; appView.hidden = true; adminView.hidden = true;
      return;
    }
    guestView.hidden = true; appView.hidden = false;
    who.textContent = "@" + user.username + (user.isAdmin ? " · admin" : "");

    renderDashboard(user);

    adminView.hidden = !user.isAdmin;
    if (user.isAdmin) renderAdmin();
  }

  function renderDashboard(user) {
    var db = ensureDB();
    var cards = myCards(user);
    var host = document.getElementById("myCards");
    if (cards.length === 0) { host.innerHTML = '<p class="muted">У вас пока нет карт.</p>'; }
    else {
      host.innerHTML = cards.map(function (c) {
        return '<div class="vcard">' +
          '<div class="chip"></div>' +
          '<div class="num">' + esc(c.number) + '</div>' +
          '<div class="row"><span>' + esc(c.holder) + '</span><span>RP · virtual</span></div>' +
          '<div class="row" style="margin-top:8px;"><span class="muted">Баланс</span><span class="bal">' + fmt(c.balance) + ' ' + CUR + '</span></div>' +
          '</div>';
      }).join("");
    }

    // мои операции
    var myCardIds = cards.map(function (c) { return c.id; });
    var myTx = db.transactions.filter(function (t) { return myCardIds.indexOf(t.cardId) !== -1; }).slice(-20).reverse();
    var txHost = document.getElementById("myTx");
    txHost.innerHTML = myTx.length ? txTable(myTx) : '<p class="muted">Операций пока нет.</p>';

    renderJobs(user);
  }

  function renderJobs(user) {
    var db = ensureDB();
    var host = document.getElementById("jobsList");
    if (!db.jobs.length) { host.innerHTML = '<p class="muted">Работ пока нет.</p>'; return; }
    host.innerHTML = db.jobs.slice().reverse().map(function (j) {
      return '<div class="card" style="margin-bottom:10px;">' +
        '<div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;">' +
        '<b>' + esc(j.title) + '</b><span class="chip gold">+' + fmt(j.reward) + ' ' + CUR + '</span></div>' +
        (j.description ? '<p class="muted" style="font-size:14px;margin-top:6px;">' + esc(j.description) + '</p>' : '') +
        '<p class="dim" style="margin-top:6px;">создал @' + esc(j.createdBy) + '</p>' +
        '</div>';
    }).join("");
  }

  function txTable(txs) {
    return '<div class="table-wrap"><table><thead><tr><th>Когда</th><th>Тип</th><th>Сумма</th><th>Карта</th><th>Кто</th><th>Заметка</th></tr></thead><tbody>' +
      txs.map(function (t) {
        return '<tr><td>' + esc(new Date(t.ts).toLocaleString("ru-RU")) + '</td><td>' + esc(t.type) + '</td><td>+' + fmt(t.amount) + ' ' + CUR + '</td><td>' + esc((cardNumberById(t.cardId) || "")) + '</td><td>' + esc(t.by) + '</td><td>' + esc(t.note) + '</td></tr>';
      }).join("") + '</tbody></table></div>';
  }
  function cardNumberById(id) { var db = ensureDB(); var c = db.cards.filter(function (x) { return x.id === id; })[0]; return c ? c.number : ""; }

  /* ---------------- админ-панель ---------------- */
  function renderAdmin() {
    var db = ensureDB();

    // выпадающий список карт для пополнения
    var sel = document.getElementById("topupCard");
    sel.innerHTML = db.cards.map(function (c) {
      return '<option value="' + esc(c.id) + '">' + esc(c.number) + ' · ' + esc(c.holder) + ' · ' + fmt(c.balance) + ' ' + CUR + '</option>';
    }).join("");

    // таблица всех карт + балансов
    var all = document.getElementById("allCards");
    var rows = db.cards.map(function (c) {
      var owner = db.users.filter(function (u) { return u.id === c.userId; })[0];
      return '<tr><td>' + esc(c.number) + '</td><td>' + esc(c.holder) + '</td><td>' + esc(owner ? "@" + owner.username : "?") + '</td><td><b>' + fmt(c.balance) + ' ' + CUR + '</b></td></tr>';
    }).join("");
    all.innerHTML = '<div class="table-wrap"><table><thead><tr><th>Карта</th><th>Держатель</th><th>Пользователь</th><th>Баланс</th></tr></thead><tbody>' + rows + '</tbody></table></div>';

    // все пользователи
    var usersHost = document.getElementById("allUsers");
    usersHost.innerHTML = '<div class="table-wrap"><table><thead><tr><th>@username</th><th>Роль</th><th>Карт</th></tr></thead><tbody>' +
      db.users.map(function (u) { return '<tr><td>@' + esc(u.username) + '</td><td>' + (u.isAdmin ? 'admin' : 'user') + '</td><td>' + db.cards.filter(function (c) { return c.userId === u.id; }).length + '</td></tr>'; }).join("") + '</tbody></table></div>';

    // все операции
    var txHost = document.getElementById("allTx");
    var txs = db.transactions.slice().reverse();
    txHost.innerHTML = txs.length ? txTable(txs) : '<p class="muted">Операций пока нет.</p>';
  }

  /* ---------------- события ---------------- */
  function bind() {
    var regForm = document.getElementById("regForm");
    var loginForm = document.getElementById("loginForm");
    var regMsg = document.getElementById("regMsg");
    var loginMsg = document.getElementById("loginMsg");

    regForm.addEventListener("submit", function (e) {
      e.preventDefault(); msg(regMsg, "");
      register(regForm.username.value, regForm.password.value)
        .then(function () { msg(regMsg, "Аккаунт создан, вы вошли.", "success"); regForm.reset(); render(); })
        .catch(function (err) { msg(regMsg, err.message, "error"); });
    });

    loginForm.addEventListener("submit", function (e) {
      e.preventDefault(); msg(loginMsg, "");
      login(loginForm.username.value, loginForm.password.value)
        .then(function () { msg(loginMsg, "Вы вошли.", "success"); loginForm.reset(); render(); })
        .catch(function (err) { msg(loginMsg, err.message, "error"); });
    });

    document.getElementById("logoutBtn").addEventListener("click", function () { logout(); render(); });

    // пополнение (админ)
    var topupForm = document.getElementById("topupForm");
    topupForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var cardId = document.getElementById("topupCard").value;
      var amount = document.getElementById("topupAmount").value;
      var note = document.getElementById("topupNote").value;
      topUpCard(cardId, amount, note)
        .then(function () { document.getElementById("topupAmount").value = ""; document.getElementById("topupNote").value = ""; renderAdmin(); })
        .catch(function (err) { alert(err.message); });
    });

    // создание работы
    var jobForm = document.getElementById("jobForm");
    jobForm.addEventListener("submit", function (e) {
      e.preventDefault();
      createJob(jobForm.title.value, jobForm.description.value, jobForm.reward.value)
        .then(function () { jobForm.reset(); render(); })
        .catch(function (err) { alert(err.message); });
    });
  }

  /* ---------------- старт ---------------- */
  function init() {
    var db = ensureDB();
    seedAdmin(db).then(function () { render(); });
    bind();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
