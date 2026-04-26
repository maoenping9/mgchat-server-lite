const { successResponse, errorResponse, jsonResponse } = require('../utils/response');
const { log } = require('../utils/logger');
const fs = require('fs');
const path = require('path');

function registerUploadRoutes(options) {
  const { DATA_PATH, MAX_UPLOAD_SIZE } = options;

  return async (req, res, url) => {
    if (url.pathname === '/api/upload/image' && req.method === 'POST') {
      const chunks = [];
      req.on('data', chunk => chunks.push(chunk));
      req.on('end', async () => {
        try {
          const buffer = Buffer.concat(chunks);
          
          if (MAX_UPLOAD_SIZE && buffer.length > MAX_UPLOAD_SIZE) {
            return errorResponse(res, `文件大小超过限制 (${MAX_UPLOAD_SIZE} bytes)`, 413);
          }
          
          const contentType = req.headers['content-type'] || 'image/jpeg';
          const ext = contentType.includes('png') ? '.png' : 
                      contentType.includes('gif') ? '.gif' : 
                      contentType.includes('webp') ? '.webp' : '.jpg';
          const imageId = `img-${Date.now()}`;
          const imageDir = path.join(DATA_PATH, 'images');
          if (!fs.existsSync(imageDir)) {
            fs.mkdirSync(imageDir, { recursive: true });
          }
          const imagePath = path.join(imageDir, `${imageId}${ext}`);
          fs.writeFileSync(imagePath, buffer);
          const stats = fs.statSync(imagePath);
          log('INFO', '图片上传成功', { imageId, size: stats.size });
          return jsonResponse(res, { 
            success: true, 
            image: { id: imageId, url: `/api/images/${imageId}${ext}`, size: stats.size, type: contentType }
          });
        } catch (err) {
          log('ERROR', '图片上传失败', { error: err.message });
          return errorResponse(res, err.message, 500);
        }
      });
      return true;
    }

    if (url.pathname.match(/^\/api\/images\/.+$/) && req.method === 'GET') {
      const imageName = url.pathname.split('/').pop();
      const imageDir = path.join(DATA_PATH, 'images');
      try {
        const files = fs.readdirSync(imageDir);
        const imageFile = files.find(f => f.startsWith(imageName.replace(/\.[^.]+$/, '')));
        if (imageFile) {
          const imagePath = path.join(imageDir, imageFile);
          const ext = path.extname(imageFile);
          const contentType = ext === '.png' ? 'image/png' : 
                              ext === '.gif' ? 'image/gif' : 
                              ext === '.webp' ? 'image/webp' : 'image/jpeg';
          res.writeHead(200, { 'Content-Type': contentType });
          return res.end(fs.readFileSync(imagePath));
        } else {
          return errorResponse(res, 'Image not found', 404);
        }
      } catch (e) {
        return errorResponse(res, e.message, 500);
      }
    }

    if (url.pathname === '/api/upload/video' && req.method === 'POST') {
      const chunks = [];
      req.on('data', chunk => chunks.push(chunk));
      req.on('end', async () => {
        try {
          const buffer = Buffer.concat(chunks);
          
          if (MAX_UPLOAD_SIZE && buffer.length > MAX_UPLOAD_SIZE) {
            return errorResponse(res, `文件大小超过限制 (${MAX_UPLOAD_SIZE} bytes)`, 413);
          }
          
          const contentType = req.headers['content-type'] || 'video/mp4';
          const ext = contentType.includes('webm') ? '.webm' : 
                      contentType.includes('ogg') ? '.ogg' : '.mp4';
          const videoId = `video-${Date.now()}`;
          const videoDir = path.join(DATA_PATH, 'videos');
          if (!fs.existsSync(videoDir)) {
            fs.mkdirSync(videoDir, { recursive: true });
          }
          const videoPath = path.join(videoDir, `${videoId}${ext}`);
          fs.writeFileSync(videoPath, buffer);
          const stats = fs.statSync(videoPath);
          log('INFO', '视频上传成功', { videoId, size: stats.size });
          return jsonResponse(res, { 
            success: true, 
            video: { id: videoId, url: `/api/videos/${videoId}${ext}`, size: stats.size, type: contentType }
          });
        } catch (err) {
          log('ERROR', '视频上传失败', { error: err.message });
          return errorResponse(res, err.message, 500);
        }
      });
      return true;
    }

    if (url.pathname.match(/^\/api\/videos\/.+$/) && req.method === 'GET') {
      const videoName = url.pathname.split('/').pop();
      const videoDir = path.join(DATA_PATH, 'videos');
      try {
        const files = fs.readdirSync(videoDir);
        const videoFile = files.find(f => f.startsWith(videoName.replace(/\.[^.]+$/, '')));
        if (videoFile) {
          const videoPath = path.join(videoDir, videoFile);
          const ext = path.extname(videoFile);
          const contentType = ext === '.webm' ? 'video/webm' : 
                              ext === '.ogg' ? 'video/ogg' : 'video/mp4';
          res.writeHead(200, { 'Content-Type': contentType });
          return res.end(fs.readFileSync(videoPath));
        } else {
          return errorResponse(res, 'Video not found', 404);
        }
      } catch (e) {
        return errorResponse(res, e.message, 500);
      }
    }

    if (url.pathname === '/api/upload/file' && req.method === 'POST') {
      const chunks = [];
      req.on('data', chunk => chunks.push(chunk));
      req.on('end', async () => {
        try {
          const buffer = Buffer.concat(chunks);
          
          if (MAX_UPLOAD_SIZE && buffer.length > MAX_UPLOAD_SIZE) {
            return errorResponse(res, `文件大小超过限制 (${MAX_UPLOAD_SIZE} bytes)`, 413);
          }
          
          const filename = req.headers['x-filename'] || `file-${Date.now()}`;
          const contentType = req.headers['content-type'] || 'application/octet-stream';
          const fileId = `file-${Date.now()}`;
          const fileDir = path.join(DATA_PATH, 'files');
          if (!fs.existsSync(fileDir)) {
            fs.mkdirSync(fileDir, { recursive: true });
          }
          const ext = path.extname(filename) || '';
          const filePath = path.join(fileDir, `${fileId}${ext}`);
          fs.writeFileSync(filePath, buffer);
          const stats = fs.statSync(filePath);
          log('INFO', '文件上传成功', { fileId, filename, size: stats.size });
          return jsonResponse(res, { 
            success: true, 
            file: { id: fileId, url: `/api/files/${fileId}${ext}`, filename, size: stats.size, type: contentType }
          });
        } catch (err) {
          log('ERROR', '文件上传失败', { error: err.message });
          return errorResponse(res, err.message, 500);
        }
      });
      return true;
    }

    if (url.pathname.match(/^\/api\/files\/.+$/) && req.method === 'GET') {
      const fileName = url.pathname.split('/').pop();
      const fileDir = path.join(DATA_PATH, 'files');
      try {
        const files = fs.readdirSync(fileDir);
        const targetFile = files.find(f => f.startsWith(fileName.replace(/\.[^.]+$/, '')));
        if (targetFile) {
          const filePath = path.join(fileDir, targetFile);
          const ext = path.extname(targetFile);
          const contentTypes = {
            '.pdf': 'application/pdf',
            '.doc': 'application/msword',
            '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            '.xls': 'application/vnd.ms-excel',
            '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            '.txt': 'text/plain',
            '.json': 'application/json',
            '.zip': 'application/zip'
          };
          const contentType = contentTypes[ext] || 'application/octet-stream';
          res.writeHead(200, { 'Content-Type': contentType });
          return res.end(fs.readFileSync(filePath));
        } else {
          return errorResponse(res, 'File not found', 404);
        }
      } catch (e) {
        return errorResponse(res, e.message, 500);
      }
    }

    return false;
  };
}

module.exports = { registerUploadRoutes };
