const express = require('express');
const axios = require('axios');
const qs = require('qs');
const app = express();
const PORT = 3000;

// --- KONFIGURASI ACCURATE (SUDAH DIISI) ---
const CLIENT_ID = '195df5ee-2167-4f90-b541-aecdba01032b';
const CLIENT_SECRET = '537bd97b9f1943b7b85ece780ad56ef6';
const REDIRECT_URI = 'http://localhost:3000/callback';
const MANUAL_HOST = 'https://zeus.accurate.id';

// Variabel Penyimpanan
let ACCESS_TOKEN = null;
let REAL_SESSION_KEY = null;

app.use(express.static('public'));

// --- 1. LOGIN ---
app.get('/auth/login', (req, res) => {
    // Meminta izin baca DO dan Barang
    const scopes = 'delivery_order_view item_view';
    const loginUrl = `https://account.accurate.id/oauth/authorize?client_id=${CLIENT_ID}&response_type=code&redirect_uri=${REDIRECT_URI}&scope=${scopes}`;
    res.redirect(loginUrl);
});

// --- 2. CALLBACK ---
app.get('/callback', async (req, res) => {
    const authCode = req.query.code;
    if (!authCode) return res.send("Gagal: Tidak ada code.");

    try {
        // A. Tukar Code jadi Token
        const authHeader = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64');
        const tokenResponse = await axios.post('https://account.accurate.id/oauth/token',
            qs.stringify({
                code: authCode,
                grant_type: 'authorization_code',
                redirect_uri: REDIRECT_URI
            }), {
            headers: {
                'Authorization': `Basic ${authHeader}`,
                'Content-Type': 'application/x-www-form-urlencoded'
            }
        });

        ACCESS_TOKEN = tokenResponse.data.access_token;

        // B. Get DB ID
        const dbList = await axios.get('https://account.accurate.id/api/db-list.do', {
            headers: { 'Authorization': `Bearer ${ACCESS_TOKEN}` }
        });

        if (dbList.data.d.length > 0) {
            const dbID = dbList.data.d[0].id;
            console.log("1. Token OK. DB ID:", dbID);

            // C. Open DB (Ke Account Center)
            const openDbResponse = await axios.get('https://account.accurate.id/api/open-db.do', {
                headers: { 'Authorization': `Bearer ${ACCESS_TOKEN}` },
                params: { id: dbID }
            });

            // --- LOGIKA CERDAS PENCARI KUNCI ---
            const responseData = openDbResponse.data;

            // Cek di lokasi A (Root/Depan) ATAU lokasi B (di dalam folder 'd')
            let sessionFound = responseData.session;
            if (!sessionFound && responseData.d) {
                sessionFound = responseData.d.session;
            }

            if (sessionFound) {
                REAL_SESSION_KEY = sessionFound;
                console.log("2. Open DB Berhasil!");
                console.log("   Session Key:", REAL_SESSION_KEY.substring(0, 10) + "...");
                res.redirect('/');
            } else {
                console.log("Gagal: Session key tidak ditemukan di respon API.");
                console.log("Respon API:", JSON.stringify(responseData, null, 2));
                res.send("Gagal membuka database (Key not found).");
            }

        } else {
            res.send("Akun tidak punya database.");
        }

    } catch (error) {
        console.error("Error Login:", error.message);
        res.send("Gagal Login. Cek Terminal.");
    }
});

// --- 3. CEK STATUS ---
app.get('/cek-status', (req, res) => {
    res.json({ login: (ACCESS_TOKEN !== null && REAL_SESSION_KEY !== null) });
});

// --- 4. CARI BARANG (MAPPING DATA SUKSES) ---
app.get('/cek-barang', async (req, res) => {
    if (!ACCESS_TOKEN || !REAL_SESSION_KEY) return res.json({ status: 'gagal', pesan: 'Belum Login.' });

    const noDO = req.query.kode.trim();
    console.log(`Mencari ID untuk DO: ${noDO}...`);

    try {
        // --- LANGKAH 1: CARI ID ---
        const searchUrl = `${MANUAL_HOST}/accurate/api/delivery-order/list.do`;
        const searchResponse = await axios.get(searchUrl, {
            headers: { 'Authorization': `Bearer ${ACCESS_TOKEN}`, 'X-Session-ID': REAL_SESSION_KEY },
            params: { keywords: noDO, fields: 'id,number' }
        });

        const searchResult = searchResponse.data.d;
        if (!searchResult || searchResult.length === 0) return res.json({ status: 'gagal', pesan: `Surat Jalan ${noDO} tidak ditemukan.` });

        const targetDO = searchResult.find(d => d.number && d.number.toUpperCase() === noDO.toUpperCase());
        if (!targetDO) return res.json({ status: 'gagal', pesan: `Nomor mirip ditemukan, tapi tidak persis sama.` });

        console.log(`ID Ditemukan: ${targetDO.id}. Mengambil detail...`);

        // --- LANGKAH 2: AMBIL DETAIL ---
        const detailUrl = `${MANUAL_HOST}/accurate/api/delivery-order/detail.do`;
        const detailResponse = await axios.get(detailUrl, {
            headers: { 'Authorization': `Bearer ${ACCESS_TOKEN}`, 'X-Session-ID': REAL_SESSION_KEY },
            params: { id: targetDO.id }
        });

        const fullData = detailResponse.data.d;

        if (fullData && fullData.detailItem) {

            // --- PERBAIKAN MAPPING DATA (SESUAI LOG JSON ANDA) ---
            const dataAsli = fullData.detailItem.map(item => {

                // 1. Ambil Nama Barang
                // Cek detailName dulu, kalau kosong baru cek item.name
                let namaBarang = item.detailName || (item.item ? item.item.name : "Tanpa Nama");

                // 2. Ambil Kode Barang
                // Ada di dalam objek 'item' properti 'no'
                let kodeBarang = item.item ? item.item.no : "-";

                // 3. Ambil Satuan (Opsional, biar keren)
                let satuan = item.itemUnit ? item.itemUnit.name : "Pcs";

                return {
                    kode: kodeBarang,           // Contoh: CA300G
                    nama: namaBarang,           // Contoh: TERRIFIC
                    qty: `${item.quantity} ${satuan}` // Contoh: 50 GLN
                };
            });

            res.json({ status: 'ketemu', data: dataAsli });
        } else {
            res.json({ status: 'gagal', pesan: 'Detail DO kosong.' });
        }

    } catch (error) {
        const msg = error.response ? JSON.stringify(error.response.data) : error.message;
        console.error("Error API:", msg);
        res.json({ status: 'gagal', pesan: 'Error: ' + msg });
    }
});

app.listen(PORT, () => {
    console.log(`Server siap di http://localhost:${PORT}`);
});