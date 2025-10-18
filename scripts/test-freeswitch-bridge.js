#!/usr/bin/env node
/**
 * Test script for the new freeswitchBridge.ts
 * This script tests the WebSocket connection and audio streaming functionality
 */

const WebSocket = require('ws');
const fs = require('fs');
const path = require('path');

// Configuration
const BRIDGE_HOST = process.env.BRIDGE_HOST || 'localhost';
const BRIDGE_PORT = process.env.BRIDGE_PORT || 5003;
const BRIDGE_URL = `ws://${BRIDGE_HOST}:${BRIDGE_PORT}/voice/fs/v1`;

console.log('🧪 Testing FreeSWITCH Bridge');
console.log(`🔗 Connecting to: ${BRIDGE_URL}`);

// Create WebSocket connection
const ws = new WebSocket(BRIDGE_URL);

ws.on('open', () => {
  console.log('✅ Connected to FreeSWITCH Bridge');
  
  // Send metadata to match the expected format
  const metadata = {
    type: 'rawAudio',
    data: {
      sampleRate: 8000,
      encoding: 'raw',
      channels: 1,
      frameSize: 20
    }
  };
  
  console.log('📤 Sending metadata:', metadata);
  ws.send(JSON.stringify(metadata));
  
  // Send a test audio chunk (silence)
  setTimeout(() => {
    console.log('🎵 Sending test audio chunk (silence)');
    const silence = Buffer.alloc(320); // 20ms of silence at 8kHz, 16-bit
    ws.send(silence);
  }, 1000);
  
  // Send another test chunk
  setTimeout(() => {
    console.log('🎵 Sending second test audio chunk');
    const silence = Buffer.alloc(320);
    ws.send(silence);
  }, 2000);
  
  // Close connection after test
  setTimeout(() => {
    console.log('🔌 Closing test connection');
    ws.close();
  }, 5000);
});

ws.on('message', (data) => {
  console.log('📥 Received message from bridge:', data.length, 'bytes');
  
  // Try to parse as JSON first
  if (typeof data === 'string' || (Buffer.isBuffer(data) && data.length > 0 && data[0] === 0x7B)) {
    try {
      const jsonData = JSON.parse(data.toString());
      
      // Handle heartbeat messages silently
      if (jsonData.type === 'heartbeat') {
        console.log('💓 Heartbeat received');
        return;
      }
      
      console.log('📨 JSON message:', jsonData);
    } catch (error) {
      console.log('📨 Text message:', data.toString());
    }
  } else {
    console.log('🎵 Binary audio data received:', data.length, 'bytes');
  }
});

ws.on('close', (code, reason) => {
  console.log(`🔌 Connection closed: ${code} ${reason}`);
  
  // Check if audio logs were created
  const audioLogsDir = path.join(process.cwd(), 'tmp', 'audio_logs');
  if (fs.existsSync(audioLogsDir)) {
    const files = fs.readdirSync(audioLogsDir);
    console.log(`📁 Audio logs directory contains ${files.length} files:`);
    files.forEach(file => {
      const filePath = path.join(audioLogsDir, file);
      const stats = fs.statSync(filePath);
      console.log(`  - ${file} (${stats.size} bytes)`);
    });
  } else {
    console.log('📁 No audio logs directory found');
  }
  
  process.exit(0);
});

ws.on('error', (error) => {
  console.error('❌ WebSocket error:', error);
  process.exit(1);
});

// Handle process termination
process.on('SIGINT', () => {
  console.log('\n🛑 Test interrupted');
  ws.close();
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('\n🛑 Test terminated');
  ws.close();
  process.exit(0);
});
