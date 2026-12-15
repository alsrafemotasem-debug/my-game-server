// سيرفر MOTASEM AI - شغال على Gemini مجاني
const express = require('express');
const app = express();
app.use(express.json());

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";

app.get('/me', (req, res) => res.json({ active: true, name: "ضيف" }));
app.get('/config', (req, res) => res.json({ model: "gemini-1.5-flash" }));
app.post('/auth/google', (req, res) => res.json({ token: "demo-token-123", me: { active: true, name: "user" } }));
app.post('/redeem', (req, res) => res.json({ ok: true, detail: "تم تفعيل الكود" }));
app.post('/pay/balance', (req, res) => res.json({ ok: true, detail: "تم الدفع بالرصيد" }));
app.post('/pay/card', (req, res) => res.json({ ok: true, detail: "تم الدفع بالبطاقة" }));
app.post('/apikeys', (req, res) => res.json({ key: "sk-motasem-demo-123" }));

// الدردشة على Gemini
app.post('/v1/chat/completions', async (req, res) => {
  try {
    const userMsg = req.body.messages?.[req.body.messages.length - 1]?.content || "مرحبا";
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=' + GEMINI_API_KEY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: userMsg }] }]
      })
    });
    const data = await r.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text || "ما قدرتش نرد توا";
    // نرجع بنفس شكل OpenAI باش التطبيق يفهم
    res.json({
      choices: [{ message: { role: "assistant", content: text } }]
    });
  } catch (e) {
    res.status(500).json({ error: { message: String(e) } });
  }
});

app.post('/v1/audio/transcriptions', (req, res) => res.json({ text: "" }));
app.post('/v1/music', (req, res) => res.json({ ok: true, url: "", detail: "تم تصميم الأغنية" }));

// فيديو - يخدم ديما
app.post('/v1/video', async (req, res) => {
  const videos = [
    "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4",
    "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4",
    "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4",
    "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4"
  ];
  const idx = Math.floor(Math.random() * videos.length);
  res.json({ ok: true, url: videos[idx], detail: "تم جلب الفيديو: " + (req.body.prompt || "") });
});

const PORT = process.env.PORT || 8000;
app.listen(PORT, () => console.log("Server on " + PORT));
