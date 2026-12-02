// Gemini orqali mahsulot rasmini tahlil qilish. AI faqat taklif beradi:
// mahsulotni sotuvga chiqarish to‘g‘risidagi yakuniy qaror admin qo‘lida.

export function bytesToBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}

export async function sha256Hex(bytes) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function analyzeProductImage(env, bytes, mimeType, categoryNames = []) {
  if (!env.GEMINI_API_KEY) return { available: false, reason: 'GEMINI_API_KEY sozlanmagan' };
  const model = env.GEMINI_MODEL || 'gemini-2.5-flash';

  const prompt = [
    'Sen O‘zbekistondagi do‘kon uchun mahsulot katalogi yordamchisisan.',
    'Rasmdagi mahsulotni tahlil qil va FAQAT JSON qaytar:',
    '{"name": "qisqa mahsulot nomi (o‘zbekcha, lotin)", "type": "mahsulot turi",',
    ' "brand": "brend yoki null", "suggested_category": "quyidagi ro‘yxatdan eng mosi yoki yangi nom",',
    ' "keywords": ["qidiruv uchun 3-6 ta so‘z"], "attributes": {"rang": "...", "hajm_yoki_ogirlik": "..."},',
    ' "confidence": 0.0-1.0}',
    `Mavjud kategoriyalar: ${categoryNames.length ? categoryNames.join(', ') : '(hali yo‘q)'}`,
  ].join('\n');

  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
    body: JSON.stringify({
      contents: [{ parts: [{ inline_data: { mime_type: mimeType, data: bytesToBase64(bytes) } }, { text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
    }),
  });
  if (!res.ok) {
    console.warn('Gemini xato', res.status, await res.text().catch(() => ''));
    return { available: false, reason: `Gemini javob bermadi (${res.status})` };
  }
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  try {
    const parsed = JSON.parse(text);
    return {
      available: true,
      name: String(parsed.name || '').slice(0, 120),
      type: parsed.type ?? null,
      brand: parsed.brand ?? null,
      suggested_category: parsed.suggested_category ?? null,
      keywords: Array.isArray(parsed.keywords) ? parsed.keywords.map(String).slice(0, 8) : [],
      attributes: parsed.attributes && typeof parsed.attributes === 'object' ? parsed.attributes : {},
      confidence: Number(parsed.confidence) || null,
    };
  } catch {
    return { available: false, reason: 'AI javobini o‘qib bo‘lmadi' };
  }
}
