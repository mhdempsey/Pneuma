import 'dotenv/config';
import { PrinterConnection } from './printer.js';
import { formatReceipt } from './formatter.js';

const PRINTER_TYPE = (process.env.PRINTER_TYPE || 'usb') as 'usb' | 'network';
const PRINTER_IP = process.env.PRINTER_IP;

async function main() {
  console.log('Connecting to printer...');
  const printer = new PrinterConnection(PRINTER_TYPE, PRINTER_IP);
  const connected = await printer.connect();

  if (!connected) {
    console.error('Could not connect to printer.');
    console.error('');
    if (PRINTER_TYPE === 'usb') {
      console.error('Troubleshooting:');
      console.error('  1. Is the printer plugged in via USB?');
      console.error('  2. Is the printer powered on?');
      console.error('  3. On macOS: Did you allow the USB accessory in System Settings?');
      console.error('  4. On macOS: Is the printer in Vendor Class mode? (Use Epson TM Utility to check)');
      console.error('  5. On Linux: Is your user in the "lp" group? (sudo usermod -a -G lp $USER)');
    } else {
      console.error('Troubleshooting:');
      console.error(`  1. Is the printer reachable at ${PRINTER_IP}:9100?`);
      console.error('  2. Is the printer powered on and connected to the network?');
    }
    process.exit(1);
  }

  console.log('Printer connected! Printing test receipt...');

  const receipt = formatReceipt({
    name: 'pneuma',
    message: 'Hello from Pneuma! If you can read this, everything is working.',
  });

  await printer.write(receipt);
  printer.close();

  console.log('Test receipt sent! Check your printer.');
}

main().catch(err => {
  console.error('Test print failed:', err);
  process.exit(1);
});
