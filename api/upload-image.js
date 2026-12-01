import { v2 as cloudinary } from 'cloudinary';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '15mb'
    }
  }
};

function parseRobustJson(str) {
  try {
    return JSON.parse(str);
  } catch (e) {
    const match = str.match(/\{[\s\S]*\}/);
    if (match) {
      let candidate = match[0];
      let end = candidate.lastIndexOf('}');
      while (end > 0) {
        try {
          return JSON.parse(candidate.slice(0, end + 1));
        } catch (err) {
          candidate = candidate.slice(0, end);
          end = candidate.lastIndexOf('}');
        }
      }
    }
  }
  return null;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const { image } = req.body || {};

    if (!image) {
      return res.status(400).json({ error: 'Image data is required' });
    }

    // 1. Primary: Cloudinary (If environment variables are added to Vercel)
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME || process.env.VITE_CLOUDINARY_CLOUD_NAME;
    const apiKey = process.env.CLOUDINARY_API_KEY || process.env.VITE_CLOUDINARY_API_KEY;
    const apiSecret = process.env.CLOUDINARY_API_SECRET;

    if (cloudName && apiKey && apiSecret) {
      try {
        cloudinary.config({
          cloud_name: cloudName,
          api_key: apiKey,
          api_secret: apiSecret
        });

        const uploadResult = await cloudinary.uploader.upload(image, {
          folder: 'omerga-warta',
          resource_type: 'image',
          transformation: [
            { quality: 'auto:good' },
            { fetch_format: 'auto' },
            { width: 1200, crop: 'limit' }
          ]
        });

        return res.status(200).json({
          success: true,
          url: uploadResult.secure_url,
          provider: 'cloudinary'
        });
      } catch (cErr) {
        console.error('Cloudinary upload error:', cErr.message);
      }
    }

    // 2. Primary Fast Direct Image CDN: Freeimage.host (permanent direct HTTPS .jpg CDN URL, works from Vercel Edge)
    try {
      const base64Body = typeof image === 'string' && image.includes(',') ? image.split(',')[1] : image;
      if (base64Body) {
        const formParams = new URLSearchParams();
        formParams.append('key', '6d207e02198a847aa98d0a2a901485a5');
        formParams.append('action', 'upload');
        formParams.append('source', base64Body);
        formParams.append('format', 'json');

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 9000);
        const fiRes = await fetch('https://freeimage.host/api/1/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: formParams.toString(),
          signal: controller.signal
        });
        clearTimeout(timeout);

        if (fiRes.ok) {
          const fiJson = await fiRes.json();
          const directUrl = fiJson?.image?.url || fiJson?.image?.display_url;
          if (directUrl && directUrl.startsWith('https://')) {
            return res.status(200).json({
              success: true,
              url: directUrl,
              provider: 'freeimage-cdn'
            });
          }
        }
      }
    } catch (fiErr) {
      console.warn('Freeimage upload note:', fiErr.message);
    }

    // 3. Secondary Direct Image CDN: Catbox (permanent direct HTTPS .jpg URL)
    try {
      const matches = typeof image === 'string' ? image.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/) : null;
      if (matches && matches.length === 3) {
        const mimeType = matches[1] || 'image/jpeg';
        const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';
        const imgBuffer = Buffer.from(matches[2], 'base64');
        const formData = new FormData();
        formData.append('reqtype', 'fileupload');
        formData.append('fileToUpload', new Blob([imgBuffer], { type: mimeType }), `omerga_${Date.now()}.${ext}`);

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000);
        const catboxRes = await fetch('https://catbox.moe/user/api.php', {
          method: 'POST',
          body: formData,
          signal: controller.signal
        });
        clearTimeout(timeout);

        if (catboxRes.ok) {
          const uploadedUrl = (await catboxRes.text()).trim();
          if (uploadedUrl && uploadedUrl.startsWith('https://')) {
            return res.status(200).json({
              success: true,
              url: uploadedUrl,
              provider: 'catbox-cdn'
            });
          }
        }
      }
    } catch (catErr) {
      console.warn('Catbox upload note:', catErr.message);
    }

    // 3. Secondary Fallback: Dedicated Cloud Storage bin for this specific image
    try {
      const createBinRes = await fetch('https://extendsclass.com/api/json-storage/bin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image })
      });

      if (createBinRes.ok) {
        const rawText = await createBinRes.text();
        const binJson = parseRobustJson(rawText);
        if (binJson && binJson.id) {
          const directUrl = `https://extendsclass.com/api/json-storage/bin/${binJson.id}`;
          return res.status(200).json({
            success: true,
            url: directUrl,
            provider: 'cloud-storage-bin'
          });
        }
      }
    } catch (binErr) {
      console.warn('Dedicated bin creation error:', binErr.message);
    }

    // 3. Fallback: Return optimized image
    return res.status(200).json({
      success: true,
      url: image,
      provider: 'fallback-direct'
    });
  } catch (error) {
    console.error('Upload handler error:', error);
    return res.status(500).json({
      error: error.message || 'Upload failed'
    });
  }
}
