# Appendix: Relevant Source Code
**CitiVoice — Kabankalan City Citizen Engagement & Municipal Incident Management System**

> **Manuscript Formatting Note:**  
> When copying these listings into Microsoft Word or Google Docs, format code blocks using a monospace font (**Consolas** or **Courier New**, **8–9 pt**, single-spaced) inside a light-bordered box so lines do not wrap awkwardly.

---

## Table of Contents

- [Appendix A — Administrator Two-Factor Authentication (2FA) Verification](#appendix-a--administrator-two-factor-authentication-2fa-verification)
- [Appendix B — AI-Powered Citizen ID Name Verification (Levenshtein & Fuzzy Token Matching)](#appendix-b--ai-powered-citizen-id-name-verification-levenshtein--fuzzy-token-matching)
- [Appendix C — Dual-AI Vision Provider Failover (Groq Primary + Gemini Backup)](#appendix-c--dual-ai-vision-provider-failover-groq-primary--gemini-backup)
- [Appendix D — Local TensorFlow.js / MobileNet Image Classification](#appendix-d--local-tensorflowjs--mobilenet-image-classification)
- [Appendix E — Kabankalan City Geofencing & Nearest Barangay Centroid Resolution](#appendix-e--kabankalan-city-geofencing--nearest-barangay-centroid-resolution)
- [Appendix F — TF-IDF Cosine Similarity & Haversine Duplicate Hazard Detection](#appendix-f--tf-idf-cosine-similarity--haversine-duplicate-hazard-detection)
- [Appendix G — Mobile Live Camera Anti-Spoofing & Visual Alignment Intake](#appendix-g--mobile-live-camera-anti-spoofing--visual-alignment-intake)
- [Appendix H — Admin GIS Command Map (Centroid Fallback, City Hall ETA & Real-Time Socket Sync)](#appendix-h--admin-gis-command-map-centroid-fallback-city-hall-eta--real-time-socket-sync)
- [Appendix I — Real-Time Pending Verification Sidebar Badge](#appendix-i--real-time-pending-verification-sidebar-badge)
- [Appendix J — Automated Database Backup Change Detection & File Rotation](#appendix-j--automated-database-backup-change-detection--file-rotation)

---

## Appendix A — Administrator Two-Factor Authentication (2FA) Verification

**File:** `backend/controllers/auth.controller.js`  
**Description:** Validates the ephemeral `mfaToken` JWT and verifies the 6-digit email OTP hash (`bcrypt.compare`) before issuing a full administrator session token. Used OTP records are immediately purged to prevent replay attacks.

```javascript
// ── Verify Admin 2FA Code ───────────────────────────────────────────────────
const verifyAdmin2FA = async (req, res) => {
  const { mfaToken, otp } = req.body || {};
  if (!mfaToken || !otp) {
    return res.status(400).json({ error: '2FA verification code is required.', field: 'otp' });
  }

  let decoded;
  try {
    decoded = jwt.verify(mfaToken, JWT_SECRET);
    if (decoded.purpose !== 'admin_2fa') {
      return res.status(401).json({ error: 'Invalid 2FA session token. Please sign in again.' });
    }
  } catch (err) {
    return res.status(401).json({ error: 'Your 2FA session has expired. Please sign in again.' });
  }

  try {
    const user = await selectById(decoded.id);
    if (!user || user.role !== 'admin') {
      return res.status(403).json({ error: 'Access denied. Administrator privileges required.' });
    }

    const record = await getAdmin2FA(user.id);
    if (!record) {
      return res.status(400).json({ error: 'No active 2FA code found. Please request a new code.', field: 'otp' });
    }

    if (new Date() > new Date(record.expires_at)) {
      return res.status(400).json({ error: 'Verification code has expired. Please click "Resend Code".', field: 'otp' });
    }

    const isValid = await bcrypt.compare(String(otp).trim(), record.otp_hash);
    if (!isValid) {
      return res.status(400).json({ error: 'Incorrect 6-digit verification code. Please check your email.', field: 'otp' });
    }

    // Clear used 2FA code
    await deleteAdmin2FA(user.id);

    // Issue standard admin JWT
    const token = sign({
      id: user.id,
      role: user.role,
      name: user.name,
      is_super_admin: Boolean(user.is_super_admin),
    });
    res.json({ success: true, token, user: safe(user) });
  } catch (err) {
    console.error('Verify admin 2FA error:', err);
    res.status(500).json({ error: 'Verification failed. Please try again.' });
  }
};
```

---

## Appendix B — AI-Powered Citizen ID Name Verification (Levenshtein & Fuzzy Token Matching)

**File:** `backend/services/idVerificationService.js`  
**Description:** Normalizes Philippine names (handling suffixes like *Jr.*, *III*, hyphens, and *Ñ/N* accent variance), computes Levenshtein edit distance, and performs order-independent token matching between the citizen's registered name and the AI OCR-extracted government ID name.

```javascript
function normalizeName(name) {
  if (!name) return '';
  let n = name.toLowerCase().trim();
  n = n.replace(/\b(jr\.?|sr\.?|iii|iv|ii|v)\b/gi, '');
  n = n.replace(/[-–—]/g, ' ');
  n = n.replace(/[^a-záàâãéèêíïóôõöúçñ\s]/gi, '');
  return n.replace(/\s+/g, ' ').trim();
}

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = a[i - 1] === b[j - 1]
        ? dp[i - 1][j - 1]
        : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[m][n];
}

function stringSimilarity(a, b) {
  if (!a && !b) return 100;
  if (!a || !b) return 0;
  const maxLen = Math.max(a.length, b.length);
  return maxLen === 0 ? 100 : Math.round((1 - levenshtein(a, b) / maxLen) * 100);
}

function compareNames(typedName, extractedName) {
  const normTyped = normalizeName(typedName);
  const normExtracted = normalizeName(extractedName);

  if (normTyped === normExtracted) {
    return { match: true, confidence: 100, reason: 'Exact match' };
  }
  if (normTyped.replace(/ñ/g, 'n') === normExtracted.replace(/ñ/g, 'n')) {
    return { match: true, confidence: 99, reason: 'Exact match (Ñ/N accent variance handled)' };
  }

  const fullSimilarity = stringSimilarity(normTyped, normExtracted);
  if (fullSimilarity >= 85) {
    return { match: true, confidence: fullSimilarity, reason: 'High similarity match' };
  }

  const typedTokens = normTyped.split(' ').filter(Boolean);
  const extractedTokens = normExtracted.split(' ').filter(Boolean);
  let matchedCount = 0;
  const usedExtracted = new Set();

  for (const tToken of typedTokens) {
    let bestMatchIdx = -1;
    let bestSim = 0;
    for (let i = 0; i < extractedTokens.length; i++) {
      if (usedExtracted.has(i)) continue;
      const sim = stringSimilarity(tToken, extractedTokens[i]);
      if (sim > bestSim) {
        bestSim = sim;
        bestMatchIdx = i;
      }
    }
    if (bestSim >= 75 && bestMatchIdx >= 0) {
      matchedCount++;
      usedExtracted.add(bestMatchIdx);
    }
  }

  const maxTokens = Math.max(typedTokens.length, extractedTokens.length);
  const tokenConfidence = Math.round((matchedCount / maxTokens) * 100);
  const leniency = matchedCount >= typedTokens.length && matchedCount >= 2;

  if (tokenConfidence >= 70 || leniency) {
    const finalConfidence = leniency ? Math.max(tokenConfidence, 92) : Math.max(tokenConfidence, fullSimilarity);
    return { match: true, confidence: Math.min(100, finalConfidence), reason: 'Token-based fuzzy match' };
  }

  return { match: false, confidence: Math.max(tokenConfidence, fullSimilarity), reason: 'Name mismatch' };
}
```

---

## Appendix C — Dual-AI Vision Provider Failover (Groq Primary + Gemini Backup)

**File:** `backend/services/aiClient.js`  
**Description:** Implements fault-tolerant AI orchestration. Every text, JSON, and vision request is routed to Groq (Llama 3.3) first and automatically fails over to Google Gemini Flash if the primary provider times out or hits rate limits.

```javascript
const groqService = require('./groqService');
const geminiService = require('./geminiService');

const PROVIDERS = { groq: groqService, gemini: geminiService };

const getProviders = () => {
  const order = (process.env.AI_PROVIDER_ORDER || 'groq,gemini')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => PROVIDERS[s]);
  return (order.length ? order : ['groq', 'gemini']).map((name) => ({ name, svc: PROVIDERS[name] }));
};

const isAvailable = () => getProviders().some(({ svc }) => svc.isAvailable());

const withFailover = (method) => async (...args) => {
  const providers = getProviders().filter(({ svc }) => svc.isAvailable() && typeof svc[method] === 'function');
  for (let i = 0; i < providers.length; i++) {
    const { name, svc } = providers[i];
    try {
      const result = await svc[method](...args);
      if (result) {
        if (i > 0) console.log(`[AI] ${method} served by backup provider: ${name}`);
        return result;
      }
      console.warn(`[AI] ${name} returned no result for ${method}; trying next provider`);
    } catch (err) {
      console.error(`[AI] ${name} threw on ${method}: ${err.message}; trying next provider`);
    }
  }
  return null;
};

module.exports = {
  isAvailable,
  generateText: withFailover('generateText'),
  generateJSON: withFailover('generateJSON'),
  generateJSONWithImage: withFailover('generateJSONWithImage'),
};
```

---

## Appendix D — Local TensorFlow.js / MobileNet Image Classification

**File:** `backend/services/imageAnalyzer.js`  
**Description:** Performs local on-server object classification using TensorFlow.js and MobileNet v2 to extract descriptive hazard tags from uploaded incident photos without requiring external cloud bandwidth.

```javascript
const tf = require('@tensorflow/tfjs');
const mobilenet = require('@tensorflow-models/mobilenet');
const Jimp = require('jimp');

let model = null;

const loadModel = async () => {
  if (!model) {
    model = await mobilenet.load({ version: 2, alpha: 1.0 });
  }
  return model;
};

const analyzeImage = async (filePath) => {
  try {
    if (!filePath) return [];

    const mNet = await loadModel();
    const image = await Jimp.read(filePath);
    image.scaleToFit(400, 400);

    const numPixels = image.bitmap.width * image.bitmap.height;
    const values = new Int32Array(numPixels * 3);

    let i = 0;
    image.scan(0, 0, image.bitmap.width, image.bitmap.height, (x, y, idx) => {
      values[i++] = image.bitmap.data[idx];     // R
      values[i++] = image.bitmap.data[idx + 1]; // G
      values[i++] = image.bitmap.data[idx + 2]; // B
    });

    const tensor = tf.tensor3d(values, [image.bitmap.height, image.bitmap.width, 3], 'int32');
    const predictions = await mNet.classify(tensor, 5);
    tensor.dispose();

    const tags = [];
    predictions.forEach((p) => {
      const names = p.className.split(',').map((n) => n.trim().toLowerCase());
      tags.push(...names);
    });
    return tags;
  } catch (err) {
    console.error('[AI] TensorFlow Image Analysis Error:', err);
    return [];
  }
};
```

---

## Appendix E — Kabankalan City Geofencing & Nearest Barangay Centroid Resolution

**File:** `backend/utils/barangayGeo.js`  
**Description:** Validates that submitted incident coordinates fall within Kabankalan City's geographic bounding box and within 22 km of any of the 32 official barangay centroids using the Haversine formula, rejecting out-of-jurisdiction reports.

```javascript
const KABANKALAN_BOUNDS = {
  minLat: 9.55,
  maxLat: 10.15,
  minLng: 122.68,
  maxLng: 123.05,
};

const OUTSIDE_CITIES_REGEX =
  /\b(Bacolod|Himamaylan|Binalbagan|Cauayan|Ilog|Candoni|Sipalay|Hinoba-an|San Enrique|Valladolid|Pontevedra|La Carlota|Moises Padilla|Isabela|Dumaguete|Mabinay|Bais|Manjuyod|Tanjay|Cebu|Iloilo|Manila|Quezon City|Davao)\b/i;

function isInsideKabankalan({ location_address, location_lat, location_lng }) {
  const lat = parseFloat(location_lat);
  const lng = parseFloat(location_lng);
  const hasCoords = !isNaN(lat) && !isNaN(lng) && lat !== 0 && lng !== 0;

  if (hasCoords) {
    if (
      lat < KABANKALAN_BOUNDS.minLat ||
      lat > KABANKALAN_BOUNDS.maxLat ||
      lng < KABANKALAN_BOUNDS.minLng ||
      lng > KABANKALAN_BOUNDS.maxLng
    ) {
      return {
        inside: false,
        reason: `Coordinates (${lat.toFixed(4)}, ${lng.toFixed(4)}) are outside the geographical boundary of Kabankalan City.`,
      };
    }

    let minDistanceKm = Infinity;
    for (const b of KABANKALAN_BARANGAY_COORDS) {
      const R = 6371;
      const dLat = (b.lat - lat) * (Math.PI / 180);
      const dLng = (b.lng - lng) * (Math.PI / 180);
      const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(lat * (Math.PI / 180)) *
          Math.cos(b.lat * (Math.PI / 180)) *
          Math.sin(dLng / 2) ** 2;
      const dist = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      if (dist < minDistanceKm) minDistanceKm = dist;
    }

    if (minDistanceKm > 22) {
      return {
        inside: false,
        reason: `Location is approx. ${minDistanceKm.toFixed(1)} km away from the nearest Kabankalan City barangay.`,
      };
    }
  }

  const address = (location_address || '').trim();
  if (address && OUTSIDE_CITIES_REGEX.test(address) && !/Kabankalan/i.test(address)) {
    const match = address.match(OUTSIDE_CITIES_REGEX);
    return {
      inside: false,
      reason: `Address refers to ${match ? match[0] : 'another municipality'}, which is outside Kabankalan City jurisdiction.`,
    };
  }

  return { inside: true };
}
```

---

## Appendix F — TF-IDF Cosine Similarity & Haversine Duplicate Hazard Detection

**File:** `backend/services/similarityService.js`  
**Description:** Combines multilingual stopword filtering (Hiligaynon, Tagalog, and English), TF-IDF cosine similarity, and Haversine GPS proximity to detect active duplicate hazards versus historical related incidents.

```javascript
const natural = require('natural');
const TfIdf = natural.TfIdf;

const haversineDistance = (lat1, lng1, lat2, lng2) => {
  const R = 6371000; // Earth radius in meters
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const cosineSimilarity = (vecA, vecB) => {
  const allTerms = new Set([...Object.keys(vecA), ...Object.keys(vecB)]);
  let dotProduct = 0, magA = 0, magB = 0;
  for (const term of allTerms) {
    const a = vecA[term] || 0;
    const b = vecB[term] || 0;
    dotProduct += a * b;
    magA += a * a;
    magB += b * b;
  }
  return magA === 0 || magB === 0 ? 0 : dotProduct / (Math.sqrt(magA) * Math.sqrt(magB));
};

const findSimilarConcerns = (targetConcern, allConcerns, options = {}) => {
  const { textThreshold = 0.35, geoRadius = 300, maxResults = 5 } = options;
  const candidates = allConcerns.filter((c) => c.id !== targetConcern.id);
  if (candidates.length === 0) return [];

  const tfidf = new TfIdf();
  tfidf.addDocument(cleanText(`${targetConcern.title} ${targetConcern.description}`));
  candidates.forEach((c) => tfidf.addDocument(cleanText(`${c.title} ${c.description}`)));

  const getVector = (docIndex) => {
    const vec = {};
    tfidf.listTerms(docIndex).forEach((item) => { vec[item.term] = item.tfidf; });
    return vec;
  };

  const targetVec = getVector(0);

  return candidates
    .map((c, i) => {
      const textScore = cosineSimilarity(targetVec, getVector(i + 1));
      let geoScore = 0;
      if (targetConcern.location_lat && targetConcern.location_lng && c.location_lat && c.location_lng) {
        const distance = haversineDistance(
          parseFloat(targetConcern.location_lat),
          parseFloat(targetConcern.location_lng),
          parseFloat(c.location_lat),
          parseFloat(c.location_lng),
        );
        if (distance <= geoRadius) geoScore = 1 - distance / geoRadius;
      }

      const isSameCategory = c.category === targetConcern.category;
      const categoryBonus = isSameCategory ? 0.15 : 0;
      const combinedScore = textScore * 0.6 + geoScore * 0.25 + categoryBonus * 0.15;
      const isCandidateActive = !c.status || ['Pending', 'In Progress'].includes(c.status);

      let matchType = 'related';
      if (textScore >= 0.85 || (textScore >= 0.70 && geoScore >= 0.5 && isSameCategory)) {
        matchType = isCandidateActive ? 'duplicate' : 'related';
      }
      return { concern: c, textScore, geoScore, combinedScore, matchType };
    })
    .filter((r) => r.textScore >= textThreshold || r.combinedScore >= 0.35)
    .sort((a, b) => b.combinedScore - a.combinedScore)
    .slice(0, maxResults);
};
```

---

## Appendix G — Mobile Live Camera Anti-Spoofing & Visual Alignment Intake

**File:** `mobile/src/screens/citizen/SubmitConcernScreen.jsx`  
**Description:** Enforces live hardware camera capture (blocking gallery uploads to prevent spoofed photos), triggers background AI visual alignment verification, and handles offline queuing seamlessly when connectivity is unavailable.

```javascript
const handleSelectImage = async (uri) => {
  setImageUri(uri);
  setImageVerification({ status: 'checking', reason: '' });

  if (!isOffline && (form.title || form.description) && verifyImageAlignment) {
    try {
      const check = await verifyImageAlignment(uri, form.title, form.description, form.category);
      if (
        check &&
        (check.imageMatchesConcern === false ||
          check.contentFlag === 'off_topic' ||
          check.contentFlag === 'inappropriate')
      ) {
        setImageVerification({
          status: 'invalid',
          reason: check.reason || t('photoMismatchWarning'),
        });
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      } else {
        setImageVerification({
          status: 'valid',
          reason: check.reason || t('photoVerified'),
        });
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
    } catch (err) {
      setImageVerification({ status: 'idle', reason: '' });
    }
  } else {
    setImageVerification({ status: 'idle', reason: '' });
  }
};

const handleImagePicker = async () => {
  // Direct hardware camera launch only (gallery upload intentionally disabled)
  const uri = await launchCamera({ aspect: [4, 3], quality: 0.6 });
  if (uri) handleSelectImage(uri);
};
```

---

## Appendix H — Admin GIS Command Map (Centroid Fallback, City Hall ETA & Real-Time Socket Sync)

**File:** `admin-web/src/pages/MapView.jsx`  
**Description:** Resolves incident coordinates with automatic fallback to Kabankalan barangay centroids when GPS is absent, computes driving distance and estimated dispatch time from City Hall, and listens to Socket.io for live map pin updates.

```javascript
function resolveConcernCoords(c) {
  if (!c) return null;
  const rawLat = parseFloat(c.location_lat);
  const rawLng = parseFloat(c.location_lng);
  if (!isNaN(rawLat) && !isNaN(rawLng) && rawLat !== 0 && rawLng !== 0) {
    return { lat: rawLat, lng: rawLng, isApproximate: false };
  }

  const candidateNames = [c.incident_barangay, c.barangay, c.user_barangay]
    .filter(Boolean)
    .map((n) => String(n).trim().toLowerCase());

  let base = null;
  for (const name of candidateNames) {
    if (KABANKALAN_BARANGAY_COORDS[name]) {
      base = KABANKALAN_BARANGAY_COORDS[name];
      break;
    }
  }
  if (!base) base = CITY_HALL_COORDS;

  // Deterministic ~30m offset per concern ID to avoid overlapping markers
  const seed = Number(c.id) || 1;
  const angle = (seed * 137.5 * Math.PI) / 180;
  return {
    lat: base.lat + Math.sin(angle) * 0.0003,
    lng: base.lng + Math.cos(angle) * 0.0003,
    isApproximate: true,
  };
}

function getCityHallDistance(lat, lng) {
  if (!lat || !lng) return null;
  const lat1 = 10.003962, lon1 = 122.805922;
  const lat2 = parseFloat(lat), lon2 = parseFloat(lng);
  if (isNaN(lat2) || isNaN(lon2)) return null;
  const R = 6371;
  const dLat = (lat2 - lat1) * (Math.PI / 180);
  const dLon = (lon2 - lon1) * (Math.PI / 180);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) * Math.sin(dLon / 2) ** 2;
  const d = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return { distanceKm: d.toFixed(1), driveMins: Math.max(2, Math.round((d / 30) * 60)) };
}
```

---

## Appendix I — Real-Time Pending Verification Sidebar Badge

**File:** `admin-web/src/components/Sidebar.jsx`  
**Description:** Subscribes to WebSocket verification events (`verification_stats_updated`, `new_verification_request`) and window focus events so administrators immediately see the live count of citizen IDs awaiting manual review.

```javascript
useEffect(() => {
  let mounted = true;

  const fetchPending = () => {
    api
      .get('/users/verification-stats')
      .then((data) => {
        if (mounted && data && typeof data.pending === 'number') {
          setPendingVerifications(data.pending);
        }
      })
      .catch(() => {});
  };

  fetchPending();

  const handleUpdate = () => fetchPending();
  socket.on('verification_stats_updated', handleUpdate);
  socket.on('new_verification_request', handleUpdate);
  window.addEventListener('cv:verification_updated', handleUpdate);
  window.addEventListener('focus', handleUpdate);

  const interval = setInterval(fetchPending, 45000);
  return () => {
    mounted = false;
    socket.off('verification_stats_updated', handleUpdate);
    socket.off('new_verification_request', handleUpdate);
    window.removeEventListener('cv:verification_updated', handleUpdate);
    window.removeEventListener('focus', handleUpdate);
    clearInterval(interval);
  };
}, []);
```

---

## Appendix J — Automated Database Backup Change Detection & File Rotation

**File:** `backend/services/backupService.js`  
**Description:** Computes an MD5 state signature across core relational tables (`users`, `concerns`, `concern_comments`, `audit_log`) to skip redundant snapshots when no data has changed, and automatically rotates old archive files beyond `MAX_BACKUPS`.

```javascript
const getCurrentDataSnapshot = async () => {
  const [rows] = await pool.query(`
    SELECT
      (SELECT COUNT(*) FROM users) AS users_count,
      (SELECT COALESCE(MAX(id), 0) FROM users) AS max_user_id,
      (SELECT COALESCE(MAX(updated_at), '1970-01-01 00:00:00') FROM users) AS max_user_updated,
      (SELECT COUNT(*) FROM concerns) AS concerns_count,
      (SELECT COALESCE(MAX(id), 0) FROM concerns) AS max_concern_id,
      (SELECT COALESCE(MAX(updated_at), '1970-01-01 00:00:00') FROM concerns) AS max_concern_updated,
      (SELECT COUNT(*) FROM concern_comments) AS comments_count,
      (SELECT COALESCE(MAX(id), 0) FROM concern_comments) AS max_comment_id,
      (SELECT COUNT(*) FROM audit_log) AS audit_count,
      (SELECT COALESCE(MAX(id), 0) FROM audit_log) AS max_audit_id
  `);

  const r = rows[0] || {};
  const snapshot = {
    users_count: Number(r.users_count || 0),
    max_user_id: Number(r.max_user_id || 0),
    concerns_count: Number(r.concerns_count || 0),
    max_concern_id: Number(r.max_concern_id || 0),
    comments_count: Number(r.comments_count || 0),
    audit_count: Number(r.audit_count || 0),
  };

  const signature = crypto.createHash('md5').update(JSON.stringify(snapshot)).digest('hex');
  return { snapshot, signature };
};

const rotateBackups = () => {
  const files = fs
    .readdirSync(BACKUP_DIR)
    .filter((f) => !f.startsWith('.') && (f.endsWith('.sql') || f.endsWith('.json')))
    .map((f) => ({ name: f, time: fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs }))
    .sort((a, b) => b.time - a.time);

  files.slice(MAX_BACKUPS).forEach(({ name }) => {
    fs.unlinkSync(path.join(BACKUP_DIR, name));
    console.log(`[Backup] Rotated old backup: ${name}`);
  });
};
```
