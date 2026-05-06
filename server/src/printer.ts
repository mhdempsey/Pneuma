import { usb, getDeviceList, type Device, type Interface, type OutEndpoint } from 'usb';
import net from 'net';

const EPSON_VENDOR_ID = 0x04b8;

export class PrinterConnection {
  private device: Device | null = null;
  private iface: Interface | null = null;
  private outEndpoint: OutEndpoint | null = null;
  private connected = false;

  private printerType: 'usb' | 'network';
  private printerIp?: string;

  constructor(printerType: 'usb' | 'network' = 'usb', printerIp?: string) {
    this.printerType = printerType;
    this.printerIp = printerIp;

    if (this.printerType === 'usb') {
      usb.on('attach', (device: Device) => {
        if (device.deviceDescriptor.idVendor === EPSON_VENDOR_ID) {
          console.log('[printer] Epson device attached — attempting reconnect');
          this.connectUsb().catch(() => {});
        }
      });

      usb.on('detach', (device: Device) => {
        if (device.deviceDescriptor.idVendor === EPSON_VENDOR_ID) {
          console.log('[printer] Epson device detached');
          this.connected = false;
          this.device = null;
          this.iface = null;
          this.outEndpoint = null;
        }
      });
    }
  }

  async connect(): Promise<boolean> {
    if (this.connected) return true;

    if (this.printerType === 'network') {
      return this.checkNetwork();
    }
    return this.connectUsb();
  }

  private async connectUsb(): Promise<boolean> {
    try {
      const devices = getDeviceList();
      const epson = devices.find(d => d.deviceDescriptor.idVendor === EPSON_VENDOR_ID);

      if (!epson) {
        this.connected = false;
        return false;
      }

      epson.open();

      const interfaces = epson.interfaces;
      if (!interfaces) {
        epson.close();
        this.connected = false;
        return false;
      }

      // Find the printer interface (class 7) or vendor-specific (class 255)
      let printerIface: Interface | null = null;
      for (const iface of interfaces) {
        const desc = iface.descriptor;
        if (desc.bInterfaceClass === 7 || desc.bInterfaceClass === 255) {
          printerIface = iface;
          break;
        }
      }

      if (!printerIface) {
        // Fallback: use the first interface
        printerIface = interfaces[0] ?? null;
      }

      if (!printerIface) {
        epson.close();
        this.connected = false;
        return false;
      }

      // Detach kernel driver if attached (important on macOS/Linux)
      try {
        if (printerIface.isKernelDriverActive()) {
          printerIface.detachKernelDriver();
        }
      } catch {
        // On macOS, detachKernelDriver can throw LIBUSB_ERROR_ACCESS
        // if the device is in Vendor Class mode (no kernel driver to detach) — safe to ignore
      }

      printerIface.claim();

      // Find the OUT endpoint (for sending data to printer)
      let outEp: OutEndpoint | null = null;
      for (const ep of printerIface.endpoints) {
        if (ep.direction === 'out') {
          outEp = ep as OutEndpoint;
          break;
        }
      }

      if (!outEp) {
        printerIface.release(() => {});
        epson.close();
        this.connected = false;
        return false;
      }

      this.device = epson;
      this.iface = printerIface;
      this.outEndpoint = outEp;
      this.connected = true;
      console.log('[printer] USB connection established');
      return true;
    } catch (err) {
      console.error('[printer] USB connection failed:', err);
      this.connected = false;
      return false;
    }
  }

  private async checkNetwork(): Promise<boolean> {
    if (!this.printerIp) return false;
    return new Promise((resolve) => {
      const socket = new net.Socket();
      socket.setTimeout(3000);
      socket.connect(9100, this.printerIp!, () => {
        socket.destroy();
        this.connected = true;
        resolve(true);
      });
      socket.on('error', () => {
        socket.destroy();
        this.connected = false;
        resolve(false);
      });
      socket.on('timeout', () => {
        socket.destroy();
        this.connected = false;
        resolve(false);
      });
    });
  }

  isConnected(): boolean {
    return this.connected;
  }

  async write(data: Buffer): Promise<void> {
    if (this.printerType === 'network') {
      return this.writeNetwork(data);
    }
    return this.writeUsb(data);
  }

  private async writeUsb(data: Buffer): Promise<void> {
    if (!this.outEndpoint) {
      throw new Error('Printer not connected');
    }

    return new Promise((resolve, reject) => {
      this.outEndpoint!.transfer(data, (error: Error | undefined) => {
        if (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code === 'EPIPE' || code === 'ECONNRESET') {
            console.log('[printer] Transfer error, retrying once...');
            this.outEndpoint!.transfer(data, (retryError: Error | undefined) => {
              if (retryError) {
                this.connected = false;
                reject(retryError);
              } else {
                resolve();
              }
            });
          } else {
            this.connected = false;
            reject(error);
          }
        } else {
          resolve();
        }
      });
    });
  }

  private async writeNetwork(data: Buffer): Promise<void> {
    if (!this.printerIp) {
      throw new Error('Printer IP not configured');
    }

    return new Promise((resolve, reject) => {
      const socket = new net.Socket();
      socket.setTimeout(10000);
      socket.connect(9100, this.printerIp!, () => {
        socket.write(data, (err) => {
          if (err) {
            reject(err);
          } else {
            socket.end();
            resolve();
          }
        });
      });
      socket.on('error', (err) => {
        this.connected = false;
        reject(err);
      });
      socket.on('timeout', () => {
        socket.destroy();
        this.connected = false;
        reject(new Error('Network printer connection timed out'));
      });
    });
  }

  close(): void {
    if (this.printerType === 'usb') {
      try {
        if (this.iface) {
          this.iface.release(true, () => {});
        }
        if (this.device) {
          this.device.close();
        }
      } catch {
        // Ignore close errors
      }
    }
    this.connected = false;
    this.device = null;
    this.iface = null;
    this.outEndpoint = null;
  }
}
