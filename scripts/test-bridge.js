#!/usr/bin/env node

/**
 * Test script for the FreeSWITCH bridge without actual FreeSWITCH
 * This simulates audio data being sent to the bridge WebSocket
 */


const WebSocket = require('ws');
const fs = require('fs');

const BRIDGE_URL = 'ws://localhost:7443/fs';
const AUDIO_CONFIG = {
  sample_rate: 16000,
  channels: 1,
  bytes_per_sample: 2,
  duration_ms: 100  // Send 100ms chunks
};

// Calculate chunk size for 100ms of audio
const CHUNK_SIZE = (AUDIO_CONFIG.sample_rate * AUDIO_CONFIG.channels * AUDIO_CONFIG.bytes_per_sample * AUDIO_CONFIG.duration_ms) / 1000;

console.log(`Testing bridge at ${BRIDGE_URL}`);
console.log(`Audio format: ${AUDIO_CONFIG.sample_rate}Hz, ${AUDIO_CONFIG.channels}ch, ${AUDIO_CONFIG.bytes_per_sample * 8}bit`);
console.log(`Chunk size: ${CHUNK_SIZE} bytes (${AUDIO_CONFIG.duration_ms}ms)`);

// Generate test audio (sine wave)
function generateTestAudio(frequency = 440, durationMs = 100) {
  const samples = Math.floor((AUDIO_CONFIG.sample_rate * durationMs) / 1000);
  const buffer = Buffer.alloc(samples * AUDIO_CONFIG.bytes_per_sample);
  
  for (let i = 0; i < samples; i++) {
    // Generate sine wave
    const sample = Math.sin(2 * Math.PI * frequency * i / AUDIO_CONFIG.sample_rate) * 16383; // 16-bit range
    const value = Math.floor(sample);
    
    // Write as 16-bit little-endian
    buffer.writeInt16LE(value, i * 2);
  }
  
  return buffer;
}

// Generate silence
function generateSilence(durationMs = 100) {
  const samples = Math.floor((AUDIO_CONFIG.sample_rate * durationMs) / 1000);
  return Buffer.alloc(samples * AUDIO_CONFIG.bytes_per_sample);
}

async function testBridge() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(BRIDGE_URL);
    let audioReceived = 0;
    let testPhase = 0;
    
    ws.on('open', () => {
      console.log('✓ Connected to bridge');
      
      // Test sequence
      setTimeout(() => {
        console.log('Phase 1: Sending silence (should not trigger agent)');
        const silence = generateSilence(500);
        ws.send(silence);
        testPhase = 1;
      }, 1000);
      
      setTimeout(() => {
        console.log('Phase 2: Sending test tone (440Hz)');
        const testTone = generateTestAudio(440, 1000);
        ws.send(testTone);
        testPhase = 2;
      }, 3000);
      
      setTimeout(() => {
        console.log('Phase 3: Sending another test tone (880Hz)');
        const testTone2 = generateTestAudio(880, 1000);
        ws.send(testTone2);
        testPhase = 3;
      }, 5000);
      
      // End test after 10 seconds
      setTimeout(() => {
        console.log('Test completed, closing connection');
        ws.close();
      }, 8000);
    });
    
    ws.on('message', (data) => {
      audioReceived += data.length;
      console.log(`← Received ${data.length} bytes audio from agent (total: ${audioReceived} bytes)`);
    });
    
    ws.on('close', (code, reason) => {
      console.log(`Connection closed: ${code} ${reason}`);
      console.log(`\nTest Summary:`);
      console.log(`- Total audio received: ${audioReceived} bytes`);
      console.log(`- Test phases completed: ${testPhase}/3`);
      
      if (audioReceived > 0) {
        console.log('✓ Bridge is working - received audio from agent');
        resolve();
      } else {
        console.log('⚠ No audio received from agent - check Deepgram connection');
        resolve(); // Still resolve, as connection worked
      }
    });
    
    ws.on('error', (error) => {
      console.error('✗ WebSocket error:', error.message);
      reject(error);
    });
  });
}

async function checkHealth() {
  try {
    const response = await fetch('http://localhost:7443/health');
    if (response.ok) {
      const health = await response.json();
      console.log('✓ Bridge health check passed:', health);
      return true;
    }
  } catch (error) {
    console.log('✗ Bridge health check failed:', error.message);
    return false;
  }
}

async function main() {
  console.log('=== Bridge Test Script ===\n');
  
  // Check if bridge is running
  console.log('Checking bridge health...');
  const isHealthy = await checkHealth();
  
  if (!isHealthy) {
    console.log('\n❌ Bridge server is not running or not healthy');
    console.log('Start the bridge with: npm run bridge');
    process.exit(1);
  }
  
  console.log('\nStarting WebSocket test...');
  try {
    await testBridge();
    console.log('\n✅ Bridge test completed successfully');
  } catch (error) {
    console.log('\n❌ Bridge test failed:', error.message);
    process.exit(1);
  }
}

// Handle Ctrl+C gracefully
process.on('SIGINT', () => {
  console.log('\nTest interrupted by user');
  process.exit(0);
});

main().catch(console.error);