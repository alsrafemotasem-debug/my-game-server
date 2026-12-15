// سيرفر MOTASEM AI - فيديو حقيقي مجاني بلا مفتاح - مصحح
const express = require('express');
const app = express();
app.use(express.json());

const GROQ_API_KEY = process.env.GROQ_API_KEY || "";

app.get('/me', (req, res) => res.json({ active: true, name: "ضيف" }));
app.get('/config', (req, res) => res.json({ model: "openai/gpt-oss-120b" }));
app.post('/auth/google', (req, res) => res.json({ token: "demo-token-123", me: { active: true, name: "user" } }));
app.post('/redeem', (req, res) => res.json({ ok: true, detail: "تم تفعيل الكود" }));
app.post('/pay/balance', (req, res) => res.json({ ok: true, detail: "تم الدفع بالرصيد" }));
app.post('/pay/card', (req, res) => res.json({ ok: true, detail: "تم الدفع بالبطاقة" }));
app.post('/apikeys', (req, res) => res.json({ key: "sk-motasem-demo-123" }));

app.post('/v1/chat/completions', async (req, res) => {
  try {
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + GROQ_API_KEY },
      body: JSON.stringify(req.body)
    });
    const data = await r.json();
    res.status(r.status).json(data);
  } catch (e) {
    res.status(500).json({ error: { message: String(e) } });
  }
});

app.post('/v1/audio/transcriptions', (req, res) => res.json({ text: "" }));
app.post('/v1/music', (req, res) => res.json({ ok: true, url: "", detail: "تم تصميم الأغنية" }));

// فيديو حقيقي مجاني - مصحح
app.post('/v1/video', async (req, res) => {
  try {
    let prompt = req.body.prompt || "cat";
    const map = { "قطة": "cat", "كلب": "dog", "بحر": "sea ocean", "طبيعة": "nature", "مدينة": "city", "سيارة": "car", "طيور": "birds", "مطر": "rain" };
    for (const k in map) prompt = prompt.replace(k, map[k]);

    const url = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrsearch=filetype:video ' + encodeURIComponent(prompt) + '&gsrnamespace=6&gsrlimit=5&prop=imageinfo&iiprop=url&origin=*';
    const r = await fetch(url);
    const data = await r.json();
    const pages = data.query ? Object.values(data.query.pages) : [];
    const video = pages.find(p => p.imageinfo && p.imageinfo[0] && p.imageinfo[0].url);

    if (video) {
      // الإصلاح: نستعمل Special:FilePath باش الرابط يخدم ديما
      const title = video.title.replace("File:", "");
      const finalUrl = "https://commons.wikimedia.org/wiki/Special:FilePath/" + encodeURIComponent(title);
      res.json({ ok: true, url: finalUrl, detail: "تم جلب الفيديو: " + prompt });
    } else {
      // فيديو افتراضي يخدم ديما
      res.json({ ok: true, url: "https://commons.wikimedia.org/wiki/Special:FilePath/Cat_playing_with_a_laser_pointer_(slow_motion).ogv", detail: "فيديو افتراضي" });
    }
  } catch (e) {
    res.json({ ok: false, detail: String(e) });
  }
});

const PORT = process.env.PORT || 8000;
app.listen(PORT, () => console.log("Server on " + PORT));
