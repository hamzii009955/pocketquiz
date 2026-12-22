// PocketQuiz server: accounts, coins, referrals, withdraw requests, admin.
// No external packages needed. Data is stored in data.json next to this file.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY || 'change-this-admin-key';
const DB_FILE = path.join(__dirname, 'data.json');
const PUBLIC = path.join(__dirname, 'public');

let db = { users: {}, withdrawals: [] };
try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch (e) {}
function saveDb() { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); }

const BONUS = [5, 10, 15, 20, 25, 30, 50];
function hash(pw, salt) { return crypto.createHash('sha256').update(salt + pw).digest('hex'); }
function today() { return new Date().toDateString(); }
function publicUser(u) {
  return {
    name: u.name, phone: u.phone, coins: u.coins, friends: u.referrals.length,
    referrals: u.referrals, code: u.code, streak: u.streak,
    lastClaim: u.lastClaim, lastQuiz: u.lastQuiz
  };
}
function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(body);
}
function readBody(req) {
  return new Promise(resolve => {
    let data = '';
    req.on('data', c => data += c);
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch (e) { resolve({}); } });
  });
}
function authUser(req) {
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  return Object.values(db.users).find(u => u.token === token) || null;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  if (p === '/api/signup' && req.method === 'POST') {
    const b = await readBody(req);
    const phone = String(b.phone || '').trim();
    if (!b.name || phone.length < 10 || String(b.password || '').length < 4)
      return send(res, 400, { error: 'Enter name, valid mobile number and password (4+ characters).' });
    if (db.users[phone]) return send(res, 400, { error: 'Account already exists. Please login.' });
    const salt = crypto.randomBytes(8).toString('hex');
    const user = {
      name: String(b.name).trim(), phone, salt, pass: hash(b.password, salt),
      coins: 400, code: 'PQ' + crypto.randomBytes(3).toString('hex').toUpperCase(),
      referrals: [], streak: 0, lastClaim: '', lastQuiz: '',
      token: crypto.randomBytes(24).toString('hex'), createdAt: new Date().toISOString(),
      referredBy: String(b.ref || '').trim().toUpperCase(), refPaid: false
    };
    db.users[phone] = user;
    saveDb();
    return send(res, 200, { token: user.token, user: publicUser(user) });
  }

  if (p === '/api/login' && req.method === 'POST') {
    const b = await readBody(req);
    const user = db.users[String(b.phone || '').trim()];
    if (!user || user.pass !== hash(String(b.password || ''), user.salt))
      return send(res, 400, { error: 'Wrong mobile number or password.' });
    user.token = crypto.randomBytes(24).toString('hex');
    saveDb();
    return send(res, 200, { token: user.token, user: publicUser(user) });
  }

  if (p.startsWith('/api/')) {
    const user = authUser(req);
    if (!user && p !== '/api/admin') return send(res, 401, { error: 'Please login first.' });

    if (p === '/api/me') return send(res, 200, { user: publicUser(user) });

    if (p === '/api/claim' && req.method === 'POST') {
      if (user.lastClaim === today()) return send(res, 400, { error: 'Bonus already claimed today.' });
      const yesterday = new Date(Date.now() - 86400000).toDateString();
      if (user.lastClaim !== yesterday) user.streak = 0;
      const amount = BONUS[user.streak % 7];
      user.coins += amount; user.streak++; user.lastClaim = today();
      saveDb();
      return send(res, 200, { amount, user: publicUser(user) });
    }

    if (p === '/api/quiz' && req.method === 'POST') {
      const b = await readBody(req);
      if (user.lastQuiz === today()) return send(res, 400, { error: 'Quiz already played today.' });
      const correct = Math.max(0, Math.min(10, parseInt(b.correct) || 0));
      const earned = correct * 10;
      user.coins += earned; user.lastQuiz = today();
      // Pay referral bonus once, when the invited friend actually plays.
      if (user.referredBy && !user.refPaid) {
        const inviter = Object.values(db.users).find(u => u.code === user.referredBy && u.phone !== user.phone);
        if (inviter) {
          inviter.coins += 200;
          inviter.referrals.push({ name: user.name, date: new Date().toISOString().slice(0, 10) });
          user.refPaid = true;
        }
      }
      saveDb();
      return send(res, 200, { earned, user: publicUser(user) });
    }

    if (p === '/api/adreward' && req.method === 'POST') {
      const day = today();
      if (user.adDay !== day) { user.adDay = day; user.adCount = 0; }
      if ((user.adCount || 0) >= 5) return send(res, 400, { error: 'Daily ad limit reached. Come back tomorrow.' });
      user.adCount = (user.adCount || 0) + 1;
      user.coins += 20;
      saveDb();
      return send(res, 200, { amount: 20, user: publicUser(user) });
    }

    if (p === '/api/withdraw' && req.method === 'POST') {
      const b = await readBody(req);
      const amount = parseInt(b.amount) || 0;
      const need = amount * 20; // 1000 coins = Rs 50
      if (user.referrals.length < 3)
        return send(res, 400, { error: 'Invite 3 friends first to unlock withdraw.' });
      if (!['Easypaisa', 'JazzCash'].includes(b.method) || !b.holder || String(b.number || '').length < 10)
        return send(res, 400, { error: 'Enter payment method, account holder name and account number.' });
      if (![50, 100, 150, 200].includes(amount))
        return send(res, 400, { error: 'Amount must be Rs 50, 100, 150 or 200.' });
      if (user.coins < need)
        return send(res, 400, { error: 'You need ' + need + ' coins for Rs ' + amount + '.' });
      const weekAgo = Date.now() - 7 * 86400000;
      const recent = db.withdrawals.filter(w => w.phone === user.phone && w.status !== 'rejected' && new Date(w.date).getTime() > weekAgo);
      const recentTotal = recent.reduce((s, w) => s + w.amount, 0);
      if (recentTotal + amount > 200)
        return send(res, 400, { error: 'Weekly withdraw limit is Rs 200.' });
      user.coins -= need;
      const wd = {
        id: crypto.randomBytes(4).toString('hex'), phone: user.phone, name: user.name,
        method: b.method, holder: String(b.holder), number: String(b.number),
        amount, coins: need, status: 'pending', date: new Date().toISOString()
      };
      db.withdrawals.push(wd);
      saveDb();
      return send(res, 200, { withdrawal: wd, user: publicUser(user) });
    }

    if (p === '/api/admin') {
      if (url.searchParams.get('key') !== ADMIN_KEY) return send(res, 403, { error: 'Wrong admin key.' });
      return send(res, 200, {
        users: Object.values(db.users).map(publicUser),
        withdrawals: db.withdrawals
      });
    }

    if (p === '/api/admin/pay' && req.method === 'POST') {
      const b = await readBody(req);
      if (b.key !== ADMIN_KEY) return send(res, 403, { error: 'Wrong admin key.' });
      const wd = db.withdrawals.find(w => w.id === b.id);
      if (!wd) return send(res, 404, { error: 'Withdrawal not found.' });
      wd.status = b.status === 'rejected' ? 'rejected' : 'paid';
      if (wd.status === 'rejected') {
        const owner = db.users[wd.phone];
        if (owner) owner.coins += wd.coins;
      }
      saveDb();
      return send(res, 200, { withdrawal: wd });
    }

    return send(res, 404, { error: 'Not found.' });
  }

  // Admin page
  if (p === '/admin') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end(`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>PocketQuiz Admin</title><style>body{font-family:sans-serif;padding:20px;background:#f8fafc}
    table{border-collapse:collapse;width:100%;background:#fff}td,th{border:1px solid #ddd;padding:8px;text-align:left}
    button{padding:8px 14px;border:0;border-radius:8px;background:#16a34a;color:#fff;font-weight:bold;cursor:pointer}
    input{padding:10px;width:280px}</style></head><body>
    <h1>PocketQuiz Admin</h1><input id="key" placeholder="Admin key"> <button onclick="load()">Load</button>
    <h2>Withdraw Requests</h2><div id="w"></div><h2>Users</h2><div id="u"></div>
    <script>
    async function load(){
      const key=document.getElementById('key').value;
      const r=await fetch('/api/admin?key='+encodeURIComponent(key));const d=await r.json();
      if(d.error){alert(d.error);return;}
      document.getElementById('w').innerHTML='<table><tr><th>Date</th><th>User</th><th>Method</th><th>Holder</th><th>Number</th><th>Amount</th><th>Status</th><th></th></tr>'+
      d.withdrawals.map(w=>'<tr><td>'+w.date.slice(0,10)+'</td><td>'+w.name+'<br>'+w.phone+'</td><td>'+w.method+'</td><td>'+w.holder+'</td><td>'+w.number+'</td><td>Rs '+w.amount+'</td><td>'+w.status+'</td><td>'+(w.status==='pending'?'<button onclick="pay(\\''+w.id+'\\')">Mark Paid</button>':'')+'</td></tr>').join('')+'</table>';
      document.getElementById('u').innerHTML='<table><tr><th>Name</th><th>Phone</th><th>Coins</th><th>Friends</th><th>Code</th></tr>'+
      d.users.map(u=>'<tr><td>'+u.name+'</td><td>'+u.phone+'</td><td>'+u.coins+'</td><td>'+u.friends+'</td><td>'+u.code+'</td></tr>').join('')+'</table>';
    }
    async function pay(id){
      const key=document.getElementById('key').value;
      await fetch('/api/admin/pay',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key,id,status:'paid'})});
      load();
    }
    </script></body></html>`);
  }

  // Static files
  const file = p === '/' ? 'index.html' : p.slice(1);
  const full = path.join(PUBLIC, file);
  if (full.startsWith(PUBLIC) && fs.existsSync(full) && fs.statSync(full).isFile()) {
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg' };
    res.writeHead(200, { 'Content-Type': types[path.extname(full)] || 'application/octet-stream' });
    return res.end(fs.readFileSync(full));
  }
  res.writeHead(404); res.end('Not found');
});

server.listen(PORT, () => console.log('PocketQuiz running on port ' + PORT));
