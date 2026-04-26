const fs = require('fs');
const path = require('path');
const { exec, spawn } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);

class VoiceMessageHandler {
  constructor(storageDir) {
    this.storageDir = storageDir;
    this.voiceDir = path.join(storageDir, 'voice');
    this.ffmpegPath = 'ffmpeg';
    this.ffprobePath = 'ffprobe';
    this.maxDuration = 60; // 最大录音时长 60 秒
    
    // 指定使用 RTX 3090 Ti (GPU 0)
    this.gpuDevice = '0';
    
    if (!fs.existsSync(this.voiceDir)) {
      fs.mkdirSync(this.voiceDir, { recursive: true });
    }
  }

  async checkFFmpeg() {
    try {
      const { stdout } = await execPromise('ffmpeg -version');
      return { available: true, version: stdout.split('\n')[0] };
    } catch (e) {
      return { available: false, error: e.message };
    }
  }

  async transcribeWithWhisper(filePath, language = 'zh') {
    return new Promise((resolve, reject) => {
      // 使用 CUDA_VISIBLE_DEVICES 指定 3090 Ti
      const env = { 
        ...process.env, 
        CUDA_VISIBLE_DEVICES: this.gpuDevice 
      };
      
      const whisper = spawn('whisper', [
        filePath,
        '--model', 'base',
        '--language', language,
        '--output_format', 'txt',
        '--output_dir', '/tmp/whisper_output',
        '--device', 'cuda'
      ], { env });

      let stdout = '';
      let stderr = '';

      whisper.stdout.on('data', (data) => {
        stdout += data.toString();
      });

      whisper.stderr.on('data', (data) => {
        stderr += data.toString();
      });

      whisper.on('close', (code) => {
        if (code === 0) {
          // 读取输出文件
          const baseName = path.basename(filePath, path.extname(filePath));
          const outputPath = `/tmp/whisper_output/${baseName}.txt`;
          
          if (fs.existsSync(outputPath)) {
            const text = fs.readFileSync(outputPath, 'utf-8').trim();
            resolve(text);
          } else {
            resolve(stdout.trim() || '');
          }
        } else {
          console.error('[Whisper] 转录失败:', stderr);
          reject(new Error(`Whisper exited with code ${code}`));
        }
      });

      whisper.on('error', (err) => {
        reject(err);
      });
    });
  }

  async transcribeQuick(filePath, language = 'zh') {
    // 快速转录：使用较小的模型，直接返回文字
    try {
      const text = await this.transcribeWithWhisper(filePath, language);
      return text;
    } catch (e) {
      console.error('[VoiceMessageHandler] 快速转录失败:', e.message);
      return null;
    }
  }

  async getAudioInfo(filePath) {
    try {
      const { stdout } = await execPromise(
        `ffprobe -v quiet -print_format json -show_format -show_streams "${filePath}"`
      );
      const info = JSON.parse(stdout);
      const audioStream = info.streams?.find(s => s.codec_type === 'audio');
      
      return {
        duration: parseFloat(info.format?.duration || 0),
        size: parseInt(info.format?.size || 0),
        format: info.format?.format_name,
        codec: audioStream?.codec_name,
        sampleRate: audioStream?.sample_rate,
        channels: audioStream?.channels,
        bitRate: parseInt(info.format?.bit_rate || 0)
      };
    } catch (e) {
      console.error('[VoiceMessageHandler] 获取音频信息失败:', e.message);
      return null;
    }
  }

  async convertToOpus(inputPath, outputPath) {
    return new Promise((resolve, reject) => {
      const ffmpeg = spawn(this.ffmpegPath, [
        '-i', inputPath,
        '-c:a', 'libopus',
        '-b:a', '64k',
        '-vbr', 'on',
        '-y',
        outputPath
      ]);

      let stderr = '';
      ffmpeg.stderr.on('data', (data) => {
        stderr += data.toString();
      });

      ffmpeg.on('close', (code) => {
        if (code === 0) {
          resolve(outputPath);
        } else {
          reject(new Error(`ffmpeg exited with code ${code}: ${stderr}`));
        }
      });

      ffmpeg.on('error', (err) => {
        reject(err);
      });
    });
  }

  async convertToMp3(inputPath, outputPath) {
    return new Promise((resolve, reject) => {
      const ffmpeg = spawn(this.ffmpegPath, [
        '-i', inputPath,
        '-c:a', 'libmp3lame',
        '-b:a', '128k',
        '-y',
        outputPath
      ]);

      let stderr = '';
      ffmpeg.stderr.on('data', (data) => {
        stderr += data.toString();
      });

      ffmpeg.on('close', (code) => {
        if (code === 0) {
          resolve(outputPath);
        } else {
          reject(new Error(`ffmpeg exited with code ${code}: ${stderr}`));
        }
      });

      ffmpeg.on('error', (err) => {
        reject(err);
      });
    });
  }

  async generateWaveform(inputPath, samplesCount = 100) {
    return new Promise((resolve, reject) => {
      const args = [
        '-i', inputPath,
        '-ac', '1',
        '-filter:a', `aresample=${samplesCount}`,
        '-f', 's16le',
        'pipe:1'
      ];

      const ffmpeg = spawn(this.ffmpegPath, args);
      const chunks = [];

      ffmpeg.stdout.on('data', (chunk) => {
        chunks.push(chunk);
      });

      ffmpeg.on('close', (code) => {
        if (code === 0) {
          const buffer = Buffer.concat(chunks);
          const waveform = [];
          
          for (let i = 0; i < buffer.length; i += 2) {
            const sample = buffer.readInt16LE(i);
            waveform.push(Math.abs(sample) / 32768);
          }
          
          resolve(waveform);
        } else {
          reject(new Error(`ffmpeg exited with code ${code}`));
        }
      });

      ffmpeg.on('error', reject);
    });
  }

  async saveVoiceMessage(file, groupId, messageId) {
    const ext = path.extname(file.name || '.ogg');
    const filename = `${messageId}${ext}`;
    const groupDir = path.join(this.voiceDir, groupId);
    
    if (!fs.existsSync(groupDir)) {
      fs.mkdirSync(groupDir, { recursive: true });
    }

    const filePath = path.join(groupDir, filename);
    
    if (file.path) {
      fs.copyFileSync(file.path, filePath);
    } else if (file.buffer) {
      fs.writeFileSync(filePath, file.buffer);
    } else if (file.data) {
      fs.writeFileSync(filePath, Buffer.from(file.data, 'base64'));
    }

    const info = await this.getAudioInfo(filePath);
    
    let opusPath = filePath;
    if (ext !== '.ogg' && ext !== '.opus') {
      opusPath = path.join(groupDir, `${messageId}.ogg`);
      await this.convertToOpus(filePath, opusPath);
    }

    const waveform = await this.generateWaveform(opusPath);

    return {
      id: messageId,
      path: opusPath,
      filename,
      duration: info?.duration || 0,
      size: info?.size || fs.statSync(filePath).size,
      waveform,
      mimeType: 'audio/ogg',
      createdAt: new Date().toISOString()
    };
  }

  getVoiceFilePath(groupId, messageId, ext = '.ogg') {
    return path.join(this.voiceDir, groupId, `${messageId}${ext}`);
  }

  deleteVoiceMessage(groupId, messageId) {
    const groupDir = path.join(this.voiceDir, groupId);
    if (!fs.existsSync(groupDir)) return false;

    const files = fs.readdirSync(groupDir);
    for (const file of files) {
      if (file.startsWith(messageId)) {
        fs.unlinkSync(path.join(groupDir, file));
        return true;
      }
    }
    return false;
  }

  async transcribeWithWhisper(filePath, model = 'base') {
    try {
      const { stdout } = await execPromise(
        `whisper "${filePath}" --model ${model} --output_format txt --output_dir /tmp/whisper_output 2>/dev/null && cat /tmp/whisper_output/*.txt`
      );
      return stdout.trim();
    } catch (e) {
      console.error('[VoiceMessageHandler] Whisper 转录失败:', e.message);
      return null;
    }
  }

  async transcribeWithAPI(filePath, apiKey, language = 'zh') {
    const FormData = require('form-data');
    const https = require('https');
    
    return new Promise((resolve, reject) => {
      const form = new FormData();
      form.append('file', fs.createReadStream(filePath));
      form.append('model', 'whisper-1');
      form.append('language', language);

      const options = {
        hostname: 'api.openai.com',
        path: '/v1/audio/transcriptions',
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          ...form.getHeaders()
        }
      };

      const req = https.request(options, (res) => {
        let data = '';
        res.on('data', (chunk) => data += chunk);
        res.on('end', () => {
          try {
            const result = JSON.parse(data);
            resolve(result.text);
          } catch (e) {
            reject(e);
          }
        });
      });

      req.on('error', reject);
      form.pipe(req);
    });
  }
}

module.exports = VoiceMessageHandler;
