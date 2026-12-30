package id.kontinu.kasir;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Kirim byte ESC/POS ke printer jaringan. Tanpa kelas Android supaya bisa diuji di laptop. */
public final class PrinterSender {
    private static final int TIMEOUT_MS = 4000;
    private static final Pattern IPV4 = Pattern.compile("(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})");

    private PrinterSender() {}

    /** Hanya alamat IP jaringan lokal dan port printer, supaya aplikasi tidak bisa dipakai menghubungi internet. */
    public static boolean allowed(String ip, int port) {
        if (ip == null || port < 9100 || port > 9109) return false;
        Matcher m = IPV4.matcher(ip);
        if (!m.matches()) return false;
        int[] p = new int[4];
        for (int i = 0; i < 4; i++) {
            p[i] = Integer.parseInt(m.group(i + 1));
            if (p[i] > 255) return false;
        }
        return p[0] == 10 || (p[0] == 192 && p[1] == 168) || (p[0] == 172 && p[1] >= 16 && p[1] <= 31);
    }

    public static void send(String ip, int port, byte[] data) throws IOException {
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(ip, port), TIMEOUT_MS);
            socket.setSoTimeout(TIMEOUT_MS);
            OutputStream out = socket.getOutputStream();
            out.write(data);
            out.flush();
            socket.shutdownOutput();
        }
    }
}
