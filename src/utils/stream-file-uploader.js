const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class StreamFileUploader {
  constructor(options = {}) {
    this.uploadDir = options.uploadDir || '/tmp/uploads';
    this.maxFileSize = options.maxFileSize || 10 * 1024 * 1024;
    this.allowedMimeTypes = options.allowedMimeTypes || [
      'image/jpeg',
      'image/png',
      'image/gif',
      'application/pdf',
      'text/plain',
      'application/json',
      'text/csv'
    ];
    this.allowedExtensions = options.allowedExtensions || [
      '.jpg', '.jpeg', '.png', '.gif', '.pdf', '.txt', '.json', '.csv',
      '.doc', '.docx', '.xls', '.xlsx', '.md', '.xml', '.html', '.css', '.js'
    ];
    this.chunkSize = options.chunkSize || 64 * 1024;
    this.log = options.log || console.log;
    
    this._ensureUploadDir();
  }

  _ensureUploadDir() {
    if (!fs.existsSync(this.uploadDir)) {
      fs.mkdirSync(this.uploadDir, { recursive: true });
      this.log('INFO', `[FileUploader] Created upload directory: ${this.uploadDir}`);
    }
  }

  generateFileName(originalName) {
    const timestamp = Date.now();
    const random = crypto.randomBytes(4).toString('hex');
    const ext = path.extname(originalName).toLowerCase();
    return `${timestamp}_${random}${ext}`;
  }

  validateFileType(filename, mimeType) {
    const ext = path.extname(filename).toLowerCase();
    
    if (!this.allowedExtensions.includes(ext)) {
      return { valid: false, error: `File extension not allowed: ${ext}` };
    }
    
    if (mimeType && !this.allowedMimeTypes.includes(mimeType)) {
      return { valid: false, error: `MIME type not allowed: ${mimeType}` };
    }
    
    return { valid: true };
  }

  async uploadStream(req, options = {}) {
    return new Promise((resolve, reject) => {
      try {
        const contentLength = parseInt(req.headers['content-length']) || 0;
        
        if (contentLength > this.maxFileSize) {
          reject(new Error(`File too large: ${contentLength} bytes (max: ${this.maxFileSize})`));
          return;
        }
        
        const originalName = options.originalName || 'upload.bin';
        const validation = this.validateFileType(originalName, req.headers['content-type']);
        
        if (!validation.valid) {
          reject(new Error(validation.error));
          return;
        }
        
        const fileName = this.generateFileName(originalName);
        const filePath = path.join(this.uploadDir, fileName);
        const writeStream = fs.createWriteStream(filePath);
        
        let receivedBytes = 0;
        const startTime = Date.now();
        
        req.on('data', (chunk) => {
          receivedBytes += chunk.length;
          
          if (receivedBytes > this.maxFileSize) {
            writeStream.destroy();
            fs.unlinkSync(filePath);
            reject(new Error(`File size limit exceeded during upload`));
            return;
          }
          
          writeStream.write(chunk);
        });
        
        req.on('end', () => {
          writeStream.end();
          
          writeStream.on('finish', () => {
            const duration = Date.now() - startTime;
            const stats = fs.statSync(filePath);
            
            resolve({
              success: true,
              fileName,
              filePath,
              originalName,
              size: stats.size,
              mimeType: req.headers['content-type'] || 'application/octet-stream',
              duration,
              speed: Math.round(stats.size / (duration / 1000))
            });
            
            this.log('INFO', `[FileUploader] Uploaded: ${fileName} (${stats.size} bytes, ${duration}ms)`);
          });
          
          writeStream.on('error', (error) => {
            reject(new Error(`Write stream error: ${error.message}`));
          });
        });
        
        req.on('error', (error) => {
          writeStream.destroy();
          if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
          }
          reject(new Error(`Request error: ${error.message}`));
        });
        
      } catch (error) {
        reject(error);
      }
    });
  }

  async uploadBuffer(buffer, originalName, mimeType) {
    try {
      if (buffer.length > this.maxFileSize) {
        throw new Error(`Buffer too large: ${buffer.length} bytes`);
      }
      
      const validation = this.validateFileType(originalName, mimeType);
      if (!validation.valid) {
        throw new Error(validation.error);
      }
      
      const fileName = this.generateFileName(originalName);
      const filePath = path.join(this.uploadDir, fileName);
      
      fs.writeFileSync(filePath, buffer);
      
      this.log('INFO', `[FileUploader] Buffer uploaded: ${fileName} (${buffer.length} bytes)`);
      
      return {
        success: true,
        fileName,
        filePath,
        originalName,
        size: buffer.length,
        mimeType: mimeType || 'application/octet-stream'
      };
    } catch (error) {
      this.log('ERROR', `[FileUploader] Buffer upload failed: ${error.message}`);
      throw error;
    }
  }

  readFileStream(filePath, chunkSize = this.chunkSize) {
    if (!fs.existsSync(filePath)) {
      throw new Error(`File not found: ${filePath}`);
    }
    
    const stats = fs.statSync(filePath);
    return {
      stream: fs.createReadStream(filePath, { highWaterMark: chunkSize }),
      size: stats.size
    };
  }

  deleteFile(fileName) {
    try {
      const filePath = path.join(this.uploadDir, fileName);
      
      if (!fs.existsSync(filePath)) {
        return { success: false, error: 'File not found' };
      }
      
      fs.unlinkSync(filePath);
      
      this.log('INFO', `[FileUploader] Deleted: ${fileName}`);
      return { success: true };
    } catch (error) {
      this.log('ERROR', `[FileUploader] Delete failed: ${error.message}`);
      return { success: false, error: error.message };
    }
  }

  getFileInfo(fileName) {
    try {
      const filePath = path.join(this.uploadDir, fileName);
      
      if (!fs.existsSync(filePath)) {
        return null;
      }
      
      const stats = fs.statSync(filePath);
      
      return {
        fileName,
        filePath,
        size: stats.size,
        createdAt: stats.birthtime,
        modifiedAt: stats.mtime,
        ext: path.extname(fileName)
      };
    } catch (error) {
      this.log('ERROR', `[FileUploader] Get file info failed: ${error.message}`);
      return null;
    }
  }

  listFiles() {
    try {
      const files = [];
      const items = fs.readdirSync(this.uploadDir);
      
      for (const item of items) {
        const filePath = path.join(this.uploadDir, item);
        const stats = fs.statSync(filePath);
        
        if (stats.isFile()) {
          files.push({
            fileName: item,
            size: stats.size,
            createdAt: stats.birthtime,
            modifiedAt: stats.mtime
          });
        }
      }
      
      return files.sort((a, b) => b.modifiedAt - a.modifiedAt);
    } catch (error) {
      this.log('ERROR', `[FileUploader] List files failed: ${error.message}`);
      return [];
    }
  }

  cleanup(maxAge = 3600000) {
    try {
      const now = Date.now();
      const files = this.listFiles();
      let cleaned = 0;
      let freedSpace = 0;
      
      for (const file of files) {
        const age = now - new Date(file.modifiedAt).getTime();
        
        if (age > maxAge) {
          const result = this.deleteFile(file.fileName);
          if (result.success) {
            cleaned++;
            freedSpace += file.size;
          }
        }
      }
      
      if (cleaned > 0) {
        this.log('INFO', `[FileUploader] Cleaned up ${cleaned} old files (${freedSpace} bytes freed)`);
      }
      
      return { cleaned, freedSpace };
    } catch (error) {
      this.log('ERROR', `[FileUploader] Cleanup failed: ${error.message}`);
      return { cleaned: 0, freedSpace: 0 };
    }
  }

  getStats() {
    try {
      const files = this.listFiles();
      let totalSize = 0;
      
      for (const file of files) {
        totalSize += file.size;
      }
      
      return {
        totalFiles: files.length,
        totalSize,
        maxSize: this.maxFileSize,
        usagePercent: ((totalSize / (this.maxFileSize * 100)) * 100).toFixed(2) + '%',
        uploadDir: this.uploadDir
      };
    } catch (error) {
      return { error: error.message };
    }
  }
}

module.exports = { StreamFileUploader };
