const multer = require('multer');
const sharp = require('sharp');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { uploadDir } = require('../config');
fs.mkdirSync(uploadDir, { recursive: true });
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 8 },
  fileFilter: (req, f, cb) => cb(/^image\/(jpeg|png|webp|gif|avif)$/.test(f.mimetype) ? null : new Error('Only JPG/PNG/WebP images are allowed'), true) });

// Saves a full size (max 1000px) and a thumbnail (t_) as WebP. Returns the file name to store in the DB.
async function saveImage(file, { width = 1000, thumb = 360 } = {}) {
  const name = crypto.randomBytes(8).toString('hex') + '.webp';
  const img = sharp(file.buffer, { failOn: 'none' }).rotate();
  await img.clone().resize({ width, height: width * 1.6 | 0, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toFile(path.join(uploadDir, name));
  await img.clone().resize({ width: thumb, height: thumb * 1.6 | 0, fit: 'inside', withoutEnlargement: true }).webp({ quality: 75 }).toFile(path.join(uploadDir, 't_' + name));
  return name;
}
function removeImage(name) { if (!name) return; for (const n of [name, 't_' + name]) fs.unlink(path.join(uploadDir, n), () => {}); }
module.exports = { upload, saveImage, removeImage };
