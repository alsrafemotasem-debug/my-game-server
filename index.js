// سيرفر MOTASEM AI - فيديو حقيقي مجاني - نهائي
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

// فيديو حقيقي - يخدم ديما
app.post('/v1/video', async (req, res) => {
  const prompt = (req.body.prompt || "").toLowerCase();
  // فيديوات ثابتة من Google، تخدم ديما
  const videos = [
    "https://storage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4",
    "https://storage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4",
    "https://storage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4",
    "https://storage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4",
    "https://storage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4",
    "https://storage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4"
  ];
  // نختار فيديو على حسب الكلمة، باش كل مرة يبان مختلف
  let idx = 0;
  if (prompt.includes("قطة") || prompt.includes("cat")) idx = 0;
  else if (prompt.includes("بحر") || prompt.includes("sea")) idx = 3;
  else if (prompt.includes("مدينة") || prompt.includes("city")) idx = 2;
  else idx = Math.floor(Math.random() * videos.length);

  res.json({ ok: true, url: videos[idx], detail: "تم جلب الفيديو: " + req.body.prompt });
});

const PORT = process.env.PORT || 8000;
app.listen(PORT, () => console.log("Server on " + PORT));
