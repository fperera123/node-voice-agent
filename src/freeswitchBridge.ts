import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import { createClient, AgentEvents } from '@deepgram/sdk';
import * as dotenv from 'dotenv';
import * as fs from 'fs';
import * as path from 'path';

dotenv.config();

const DEEPGRAM_API_KEY = process.env.DEEPGRAM_API_KEY;

if (!DEEPGRAM_API_KEY) {
  console.error('Please set your DEEPGRAM_API_KEY in the .env file');
  process.exit(1);
}

// 🎵 REAL-TIME STREAMING CONFIGURATION
// Streams audio chunks immediately for v1.03 compatibility
const AUDIO_CONFIG = {
  encoding: 'linear16' as const,
  sample_rate: 8000,  // Match FreeSWITCH codec rate (8kHz PCMU)
  channels: 1,        // Mono audio
  bytes_per_sample: 2 // 16-bit samples = 2 bytes per sample
};

const deepgram = createClient(DEEPGRAM_API_KEY);

// Create HTTP server optimized for real-time audio streaming
const server = createServer();
const wss = new WebSocketServer({ 
  server, 
  path: '/voice/fs/v1',
  perMessageDeflate: false,    // Critical: No compression for real-time audio
  maxPayload: 2 * 1024 * 1024, // 2MB max payload for large audio chunks
  backlog: 511                 // Increase connection queue
});

// Track active connections with audio logging
const connections = new Map<string, {
  fsSocket: any;
  dgAgent: any;
  agentReady: boolean;
  startTime: number;
  audioStats: {
    totalBytes: number;
    totalFrames: number;
    lastLogTime: number;
    streamedChunks: number;
  };
  audioLogFile?: fs.WriteStream;
  audioLogPath?: string;
}>();

// Ensure audio logs directory exists
const AUDIO_LOGS_DIR = path.join(process.cwd(), 'tmp', 'audio_logs');
if (!fs.existsSync(AUDIO_LOGS_DIR)) {
  fs.mkdirSync(AUDIO_LOGS_DIR, { recursive: true });
  console.log(`📁 Created audio logs directory: ${AUDIO_LOGS_DIR}`);
}

// Helper function to create WAV file header
function createWavHeader(sampleRate: number, channels: number, bitsPerSample: number, dataLength: number): Buffer {
  const header = Buffer.alloc(44);
  
  // RIFF header
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataLength, 4);
  header.write('WAVE', 8);
  
  // fmt chunk
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // fmt chunk size
  header.writeUInt16LE(1, 20);  // PCM format
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * bitsPerSample / 8, 28); // byte rate
  header.writeUInt16LE(channels * bitsPerSample / 8, 32); // block align
  header.writeUInt16LE(bitsPerSample, 34);
  
  // data chunk
  header.write('data', 36);
  header.writeUInt32LE(dataLength, 40);
  
  return header;
}

// Helper function to create audio log file
function createAudioLogFile(connectionId: string): { logFile: fs.WriteStream; logPath: string } {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').split('T')[1].split('.')[0];
  const filename = `${timestamp}_connection_${connectionId}_deepgram_sts_output.wav`;
  const logPath = path.join(AUDIO_LOGS_DIR, filename);
  
  console.log(`🎵 Creating audio log for connection ${connectionId}: ${filename}`);
  
  const logFile = fs.createWriteStream(logPath);
  
  // Write WAV header (will be updated when file is closed)
  const header = createWavHeader(AUDIO_CONFIG.sample_rate, AUDIO_CONFIG.channels, 16, 0);
  logFile.write(header);
  
  return { logFile, logPath };
}

// Helper function to close audio log file
function closeAudioLogFile(logFile: fs.WriteStream, logPath: string, totalDataLength: number): void {
  try {
    // Update WAV header with actual data length
    const header = createWavHeader(AUDIO_CONFIG.sample_rate, AUDIO_CONFIG.channels, 16, totalDataLength);
    
    // Close the file first
    logFile.end();
    
    // Reopen and update header
    const fd = fs.openSync(logPath, 'r+');
    fs.writeSync(fd, header, 0, header.length, 0);
    fs.closeSync(fd);
    
    console.log(`✅ Closed audio log: ${logPath} (${totalDataLength} bytes)`);
  } catch (error) {
    console.error(`❌ Error closing audio log: ${error}`);
  }
}

wss.on('connection', async (fsSocket, req) => {
  const connectionId = `${req.socket.remoteAddress}:${req.socket.remotePort}:${Date.now()}`;
  console.log(`\n🔗 New FreeSWITCH connection: ${connectionId}`);
  console.log(`📍 URL: ${req.url}`);
  
  // 🚀 v1.0.3: Log connection headers for debugging
  console.log(`📋 Connection headers:`, req.headers);
  
  // 🚀 CRITICAL: Configure socket for real-time streaming
  try {
    (fsSocket as any)._socket?.setNoDelay?.(true);  // Disable Nagle's algorithm for immediate sending
    (fsSocket as any)._socket?.setKeepAlive?.(true, 30000); // Keep connection alive
  } catch (e) {
    // Ignore if not supported
  }

  // Create audio log file for this connection
  const { logFile, logPath } = createAudioLogFile(connectionId);

  // Create Deepgram agent connection
  const dgAgent = deepgram.agent();
  
  const connectionState = {
    fsSocket,
    dgAgent,
    agentReady: false,
    startTime: Date.now(),
    audioStats: {
      totalBytes: 0,
      totalFrames: 0,
      lastLogTime: Date.now(),
      streamedChunks: 0
    },
    audioLogFile: logFile,
    audioLogPath: logPath
  };
  
  connections.set(connectionId, connectionState);

  // Setup Deepgram agent event handlers
  dgAgent.on(AgentEvents.Open, () => {
    console.log(`🤖 Deepgram agent connected`);
  });

  dgAgent.on('Welcome', (data: any) => {
    console.log(`🚀 Agent ready for conversation`);
    
    // Configure agent for optimal real-time performance
    dgAgent.configure({
      audio: {
        input: {
          encoding: AUDIO_CONFIG.encoding,
          sample_rate: AUDIO_CONFIG.sample_rate
        },
        output: {
          encoding: AUDIO_CONFIG.encoding,
          sample_rate: AUDIO_CONFIG.sample_rate,
          container: 'none'
        }
      },
      agent: {
        language: 'en',
        listen: {
          provider: {
            type: 'deepgram',
            model: 'nova-2'  // Faster than nova-3 for real-time
          }
        },
        think: {
          provider: {
            type: 'open_ai',
            model: 'gpt-4o'
          },
          prompt: 'Start Greeting with "Hi! How can I help you?"'
        },
        speak: {
          provider: {
            type: 'deepgram',
            model: 'aura-2-thalia-en'
          }
        },
        greeting: 'Hi! How can I help you?'
      }
    });
    
    connectionState.agentReady = true;
  });

  dgAgent.on('SettingsApplied', (data: any) => {
    console.log(`⚙️  Agent configuration applied`);
  });

  // 🎵 REAL-TIME STREAMING: Send audio chunks immediately for v1.03 compatibility
  // mod_audio_stream v1.03 supports raw binary streaming without JSON wrapper
  dgAgent.on(AgentEvents.Audio, (audioBuffer: Buffer) => {
    // Skip if connection is not ready
    if (fsSocket.readyState !== fsSocket.OPEN || !connectionState.agentReady) {
      return;
    }

    try {
      console.log(`🎵 DEBUG: Received audio from Deepgram - ${audioBuffer.length} bytes`);
      
      // 🚀 v1.0.3: Try JSON format first for debugging
      const base64Audio = audioBuffer.toString('base64');
      const jsonMessage = {
        type: 'streamAudio',
        data: {
          audioDataType: 'raw',
          sampleRate: 8000, // Match FreeSWITCH expectation
          audioData: base64Audio
        }
      };
      
      console.log(`📤 Sending JSON message: type=${jsonMessage.type}, dataLength=${base64Audio.length}, sampleRate=${jsonMessage.data.sampleRate}`);
      fsSocket.send(JSON.stringify(jsonMessage));
      
      // 🎵 AUDIO LOGGING: Write to audio log file
      if (connectionState.audioLogFile && !connectionState.audioLogFile.destroyed) {
        try {
          connectionState.audioLogFile.write(audioBuffer);
        } catch (error) {
          console.error(`❌ Error writing to audio log: ${error}`);
        }
      }
      
      // Update stats (non-blocking)
      connectionState.audioStats.streamedChunks += 1;
      connectionState.audioStats.totalBytes += audioBuffer.length;
      
      // Log streaming progress
      const now = Date.now();
      if (now - connectionState.audioStats.lastLogTime > 2000) {
        console.log(`🎵 Streaming audio: ${connectionState.audioStats.streamedChunks} chunks (${connectionState.audioStats.totalBytes} bytes total)`);
        connectionState.audioStats.lastLogTime = now;
      }
      
    } catch (error) {
      console.error(`❌ Audio streaming error:`, error);
    }
  });

  dgAgent.on(AgentEvents.UserStartedSpeaking, () => {
    console.log(`🎤 User started speaking...`);
  });

  dgAgent.on(AgentEvents.AgentThinking, () => {
    console.log(`🔇 User stopped speaking, agent is thinking...`);
  });

  dgAgent.on(AgentEvents.ConversationText, (message: { role: string; content: string }) => {
    const timestamp = new Date().toISOString().split('T')[1].split('.')[0];
    const roleIcon = message.role === 'user' ? '👤' : '🤖';
    console.log(`\n[${timestamp}] ${roleIcon} ${message.role.toUpperCase()}: ${message.content}`);
  });

  dgAgent.on(AgentEvents.AgentStartedSpeaking, () => {
    console.log(`🤖 Agent started speaking - streaming audio in real-time...`);
  });

  dgAgent.on(AgentEvents.AgentAudioDone, () => {
    console.log(`✅ Agent finished speaking - real-time streaming complete`);
  });

  dgAgent.on(AgentEvents.Error, (error: Error) => {
    console.error(`Agent error for ${connectionId}:`, error);
  });

  dgAgent.on(AgentEvents.Close, () => {
    console.log(`Agent connection closed for ${connectionId}`);
    if (fsSocket.readyState === fsSocket.OPEN) {
      fsSocket.close();
    }
  });

  // Handle incoming messages from FreeSWITCH (binary PCM or JSON)
  fsSocket.on('message', (data: Buffer | string) => {
    if (!connectionState.agentReady) {
      return;
    }

    // Check if this is a text message (JSON) or binary audio data
    if (typeof data === 'string' || (Buffer.isBuffer(data) && data.length > 0 && data[0] === 0x7B)) {
      // This looks like JSON (starts with '{' = 0x7B)
      try {
        const textData = typeof data === 'string' ? data : data.toString('utf8');
        const jsonData = JSON.parse(textData);
        console.log(`📨 Received JSON from FreeSWITCH:`, jsonData);
        
        // 🚀 v1.0.3: Handle mod_audio_stream events
        if (jsonData.status) {
          switch (jsonData.status) {
            case 'connected':
              console.log(`🔗 mod_audio_stream connected successfully`);
              break;
            case 'disconnected':
              console.log(`🔌 mod_audio_stream disconnected: ${jsonData.message?.reason || 'Unknown reason'}`);
              break;
            case 'error':
              console.error(`❌ mod_audio_stream error: ${jsonData.message?.error || 'Unknown error'}`);
              break;
          }
        }
        
        // Handle playback events from v1.0.3
        if (jsonData.type === 'streamAudio' && jsonData.data) {
          console.log(`🎵 Received audio playback request from mod_audio_stream`);
          // The audio will be automatically played by mod_audio_stream v1.0.3
          // No additional action needed - this is handled by the module
        }
        
        // Handle heartbeat messages (ignore them, just for connection keep-alive)
        if (jsonData.type === 'heartbeat') {
          // Silently acknowledge heartbeat to keep connection alive
          return;
        }
        
        return;
      } catch (error) {
        console.warn(`⚠️  Failed to parse JSON message:`, error);
      }
    }

    // Handle binary PCM audio data
    const audioData = Buffer.isBuffer(data) ? data : Buffer.from(data);
    
    // Validate frame size (should be multiples of bytes_per_sample)
    if (audioData.length % AUDIO_CONFIG.bytes_per_sample !== 0) {
      console.warn(`⚠️  Invalid PCM frame size: ${audioData.length} bytes`);
      return;
    }

    try {
      // Convert Buffer to ArrayBuffer for Deepgram SDK compatibility
      const arrayBuffer = audioData.buffer.slice(audioData.byteOffset, audioData.byteOffset + audioData.byteLength);
      dgAgent.send(arrayBuffer);
      
      // Update audio statistics
      connectionState.audioStats.totalBytes += audioData.length;
      connectionState.audioStats.totalFrames += 1;
      
      // Log aggregated stats every 10 seconds instead of every frame
      const now = Date.now();
      if (now - connectionState.audioStats.lastLogTime > 10000) {
        const avgFrameSize = Math.round(connectionState.audioStats.totalBytes / connectionState.audioStats.totalFrames);
        const durationSeconds = ((now - connectionState.startTime) / 1000).toFixed(1);
        console.log(`🎤 Audio stats: ${connectionState.audioStats.totalFrames} frames, ${connectionState.audioStats.totalBytes} bytes total (avg ${avgFrameSize} bytes/frame) - ${durationSeconds}s session`);
        connectionState.audioStats.lastLogTime = now;
      }
    } catch (error) {
      console.error(`❌ Error forwarding audio to agent:`, error);
    }
  });

  fsSocket.on('close', (code: number, reason: string) => {
    const sessionDuration = ((Date.now() - connectionState.startTime) / 1000).toFixed(1);
    console.log(`🔌 Connection closed: ${code} ${reason} (${sessionDuration}s session)`);
    
    // Close audio log file
    if (connectionState.audioLogFile && !connectionState.audioLogFile.destroyed) {
      closeAudioLogFile(connectionState.audioLogFile, connectionState.audioLogPath!, connectionState.audioStats.totalBytes);
    }
    
    // Clean up agent connection
    if (dgAgent) {
      dgAgent.disconnect();
    }
    
    connections.delete(connectionId);
  });

  fsSocket.on('error', (error: Error) => {
    console.error(`❌ WebSocket error for ${connectionId}:`, error);
    
    // Try to reconnect if it's a connection error
    if (error.message.includes('ECONNRESET') || error.message.includes('EPIPE')) {
      console.log(`🔄 Attempting to recover connection ${connectionId}...`);
      // The connection will be cleaned up and a new one can be established
    }
  });

  // Send ping periodically to keep connection alive
  const pingInterval = setInterval(() => {
    if (fsSocket.readyState === fsSocket.OPEN) {
      fsSocket.ping();
    } else {
      clearInterval(pingInterval);
    }
  }, 10000); // 10 seconds - more frequent pings

  // Add pong handler to detect connection health
  fsSocket.on('pong', () => {
    console.log(`🏓 Pong received for connection ${connectionId}`);
  });

  // Add connection state monitoring
  const connectionMonitor = setInterval(() => {
    if (fsSocket.readyState !== fsSocket.OPEN) {
      console.log(`⚠️ Connection ${connectionId} is not open, state: ${fsSocket.readyState}`);
      clearInterval(connectionMonitor);
    }
  }, 5000); // Check every 5 seconds

  // Add heartbeat to prevent timeout during audio playback
  const heartbeatInterval = setInterval(() => {
    if (fsSocket.readyState === fsSocket.OPEN) {
      // Send a small heartbeat message to keep connection alive
      try {
        fsSocket.send(JSON.stringify({ type: 'heartbeat', timestamp: Date.now() }));
      } catch (error) {
        console.error(`❌ Error sending heartbeat for ${connectionId}:`, error);
        clearInterval(heartbeatInterval);
      }
    } else {
      clearInterval(heartbeatInterval);
    }
  }, 5000); // Send heartbeat every 5 seconds

  // Clean up intervals on connection close
  const originalCloseHandler = fsSocket.listeners('close')[0];
  fsSocket.removeAllListeners('close');
  fsSocket.on('close', (code: number, reason: string) => {
    clearInterval(pingInterval);
    clearInterval(connectionMonitor);
    clearInterval(heartbeatInterval);
    if (originalCloseHandler) {
      originalCloseHandler(code, reason);
    }
  });
});

// Health check endpoint
server.on('request', (req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      status: 'ok',
      connections: connections.size,
      uptime: process.uptime(),
      audioLogsDir: AUDIO_LOGS_DIR
    }));
  } else {
    res.writeHead(404);
    res.end('Not Found');
  }
});

const PORT = process.env.BRIDGE_PORT || 5003;

server.listen(PORT, () => {
  console.log(`FreeSWITCH bridge server listening on port ${PORT}`);
  console.log(`WebSocket endpoint: ws://localhost:${PORT}/voice/fs/v1`);
  console.log(`Health check: http://localhost:${PORT}/health`);
  console.log(`Audio format: ${AUDIO_CONFIG.encoding} ${AUDIO_CONFIG.sample_rate}Hz ${AUDIO_CONFIG.channels}ch`);
  console.log(`Audio logs directory: ${AUDIO_LOGS_DIR}`);
});

// Graceful shutdown
function shutdown() {
  console.log('\nShutting down bridge server...');
  
  // Close all connections and audio logs
  connections.forEach((conn, id) => {
    console.log(`Closing connection ${id}`);
    
    // Close audio log file
    if (conn.audioLogFile && !conn.audioLogFile.destroyed) {
      closeAudioLogFile(conn.audioLogFile, conn.audioLogPath!, conn.audioStats.totalBytes);
    }
    
    if (conn.dgAgent) conn.dgAgent.disconnect();
    if (conn.fsSocket?.readyState === conn.fsSocket?.OPEN) conn.fsSocket.close();
  });
  
  connections.clear();
  
  server.close(() => {
    console.log('Bridge server shutdown complete');
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

export default server;
