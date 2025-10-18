import { spawn, ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

interface Service {
  name: string;
  command: string;
  args: string[];
  process?: ChildProcess;
  port?: number;
}

class ProcessManager {
  private services: Service[] = [];
  private pidFile: string;

  constructor() {
    this.pidFile = path.join(process.cwd(), 'tmp', 'services.pid');
    this.ensureTmpDir();
  }

  private ensureTmpDir(): void {
    const tmpDir = path.join(process.cwd(), 'tmp');
    if (!fs.existsSync(tmpDir)) {
      fs.mkdirSync(tmpDir, { recursive: true });
    }
  }

  addService(service: Service): void {
    this.services.push(service);
  }

  async startAll(): Promise<void> {
    console.log('🚀 Starting all services...\n');

    const startPromises = this.services.map(service => this.startService(service));
    await Promise.all(startPromises);

    // Save PIDs to file for later cleanup
    this.savePids();
    
    console.log('\n✅ All services started successfully!');
    console.log('\n📋 Service Status:');
    this.services.forEach(service => {
      if (service.process) {
        console.log(`   ${service.name}: PID ${service.process.pid} (Port: ${service.port || 'N/A'})`);
      }
    });
    console.log('\n💡 Press Ctrl+C to stop all services');
  }

  private async startService(service: Service): Promise<void> {
    return new Promise((resolve, reject) => {
      console.log(`🔄 Starting ${service.name}...`);
      
      const childProcess = spawn('npx', ['ts-node', service.command, ...service.args], {
        stdio: 'inherit',
        shell: true
      });

      service.process = childProcess;

      // Handle process events
      childProcess.on('error', (error) => {
        console.error(`❌ Error starting ${service.name}:`, error);
        reject(error);
      });

      childProcess.on('exit', (code, signal) => {
        if (code !== 0 && code !== null) {
          console.error(`❌ ${service.name} exited with code ${code}`);
        }
      });

      // Give the service a moment to start
      setTimeout(() => {
        if (childProcess.pid) {
          console.log(`✅ ${service.name} started (PID: ${childProcess.pid})`);
          resolve();
        } else {
          reject(new Error(`Failed to start ${service.name}`));
        }
      }, 1000);
    });
  }

  async stopAll(): Promise<void> {
    console.log('\n🛑 Stopping all services...\n');

    const stopPromises = this.services.map(service => this.stopService(service));
    await Promise.all(stopPromises);

    // Clean up PID file
    this.cleanupPids();
    
    console.log('\n✅ All services stopped successfully!');
  }

  private async stopService(service: Service): Promise<void> {
    return new Promise((resolve) => {
      if (service.process && service.process.pid) {
        console.log(`🔄 Stopping ${service.name} (PID: ${service.process.pid})...`);
        
        // Try graceful shutdown first
        service.process.kill('SIGTERM');
        
        // Force kill after 5 seconds if still running
        const forceKill = setTimeout(() => {
          if (service.process && !service.process.killed) {
            console.log(`⚠️  Force killing ${service.name}...`);
            service.process.kill('SIGKILL');
          }
        }, 5000);

        service.process.on('exit', () => {
          clearTimeout(forceKill);
          console.log(`✅ ${service.name} stopped`);
          resolve();
        });
      } else {
        console.log(`⚠️  ${service.name} was not running`);
        resolve();
      }
    });
  }

  private savePids(): void {
    const pids = this.services
      .filter(service => service.process?.pid)
      .map(service => ({ name: service.name, pid: service.process!.pid }));
    
    fs.writeFileSync(this.pidFile, JSON.stringify(pids, null, 2));
  }

  private cleanupPids(): void {
    if (fs.existsSync(this.pidFile)) {
      fs.unlinkSync(this.pidFile);
    }
  }

  // Handle cleanup on process exit
  setupGracefulShutdown(): void {
    const shutdown = async () => {
      console.log('\n🛑 Received shutdown signal...');
      await this.stopAll();
      process.exit(0);
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    process.on('SIGQUIT', shutdown);
  }
}

// Main execution
async function main() {
  const command = process.argv[2];

  const manager = new ProcessManager();
  
  // Define services
  manager.addService({
    name: 'HTTP Server',
    command: 'src/serve.ts',
    args: [],
    port: 8000
  });

  manager.addService({
    name: 'FreeSWITCH Bridge',
    command: 'src/freeswitchBridge.ts',
    args: [],
    port: 5003
  });

  manager.setupGracefulShutdown();

  if (command === 'start') {
    await manager.startAll();
  } else if (command === 'stop') {
    await manager.stopAll();
  } else {
    console.log('Usage:');
    console.log('  npm run start:all    - Start all services');
    console.log('  npm run stop:all     - Stop all services');
    process.exit(1);
  }
}

// Handle uncaught exceptions
process.on('uncaughtException', (error) => {
  console.error('❌ Uncaught Exception:', error);
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('❌ Unhandled Rejection at:', promise, 'reason:', reason);
  process.exit(1);
});

main().catch(console.error);
