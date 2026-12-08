export const config = { api: { bodyParser: false } };

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'apikey, authorization, content-type, prefer, x-upsert');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const SUPABASE_URL = 'https://zbdhvfexyjocxqmkobdo.supabase.co';
  const BUCKET = 'gec_bucket';
  const path = req.url.replace(/^\/api/, '') || '/';

  // With bodyParser disabled, req.body is never populated. Read the raw
  // stream once and keep the bytes so they can be forwarded verbatim.
  let rawBody;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    rawBody = Buffer.concat(chunks);
  }

  // JSON.parse rejects a leading UTF-8 BOM; PowerShell's Out-File writes one.
  const readJson = () => JSON.parse(rawBody.toString('utf8').replace(/^\uFEFF/, '') || '{}');

  // ─── PHOTO BYTE UPLOAD ───
  if (path === '/photo-upload' && req.method === 'POST') {
    let parsed;
    try {
      parsed = readJson();
    } catch (e) {
      return res.status(400).json({ error: 'Invalid JSON body' });
    }

    const { base64, filename } = parsed || {};
    if (!base64 || !filename) return res.status(400).json({ error: 'Missing base64 or filename' });

    try {
      const buffer = Buffer.from(base64.split(',')[1] || base64, 'base64');
      if (buffer.length === 0) return res.status(400).json({ error: 'Decoded image is empty' });

      const up = await fetch(
        `${SUPABASE_URL}/storage/v1/object/${BUCKET}/${encodeURIComponent(filename)}`,
        {
          method: 'POST',
          headers: {
            apikey: req.headers['apikey'] || '',
            Authorization: req.headers['authorization'] || '',
            'x-upsert': 'true',
            'Content-Type': 'image/jpeg'
          },
          body: buffer
        }
      );

      if (!up.ok) return res.status(500).json({ error: await up.text() });

      return res.status(200).json({
        success: true,
        bytes: buffer.length,
        url: `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers.host}/api/storage/v1/object/public/${BUCKET}/${encodeURIComponent(filename)}`
      });
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  }

  // ─── DB / REST / EDGE FUNCTION PASS-THROUGH ───
  const target = SUPABASE_URL + path;

  try {
    const headers = {
      apikey: req.headers['apikey'] || '',
      Authorization: req.headers['authorization'] || '',
      'Content-Type': req.headers['content-type'] || 'application/json'
    };

    const prefer = req.headers['prefer'];
    if (prefer) headers.Prefer = prefer;

    const response = await fetch(target, {
      method: req.method,
      headers,
      body: rawBody && rawBody.length > 0 ? rawBody : undefined
    });

    const buffer = await response.arrayBuffer();
    res.setHeader('Content-Type', response.headers.get('content-type') || 'application/json');
    res.status(response.status).send(Buffer.from(buffer));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
}
