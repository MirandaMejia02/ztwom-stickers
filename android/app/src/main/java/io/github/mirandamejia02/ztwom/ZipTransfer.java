package io.github.mirandamejia02.ztwom;

import java.io.BufferedInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.TimeUnit;

final class ZipTransfer implements AutoCloseable {
    private static final int PORT = 45871;
    static final long MAX_BYTES = 100L * 1024 * 1024;
    private static final long WAIT_NANOS = TimeUnit.SECONDS.toNanos(90);
    private static final char[] HEX = "0123456789abcdef".toCharArray();
    private final ServerSocket listener = new ServerSocket();
    private final String token;
    private volatile Socket active;

    ZipTransfer(String token) throws IOException {
        this.token = token;
        try {
            listener.setReuseAddress(true);
            listener.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), PORT));
            listener.setSoTimeout(1000);
        } catch (IOException error) {
            listener.close();
            throw error;
        }
    }

    void receive(Path destination) throws IOException {
        long deadline = System.nanoTime() + WAIT_NANOS;
        while (!listener.isClosed() && System.nanoTime() < deadline) {
            Socket connection;
            try {
                connection = listener.accept();
            } catch (SocketTimeoutException timeout) {
                continue;
            }
            active = connection;
            try (connection) {
                if (listener.isClosed()) throw new IOException("Transferencia cancelada.");
                connection.setSoTimeout(5000);
                if (handle(connection, destination, deadline)) return;
            } catch (SocketTimeoutException timeout) {
                Files.deleteIfExists(destination);
            } finally {
                active = null;
            }
        }
        throw new SocketTimeoutException("Firefox no entregó el ZIP a tiempo.");
    }

    private boolean handle(Socket connection, Path destination, long deadline) throws IOException {
        try {
            return handleRequest(connection, destination, deadline);
        } catch (InvalidRequest error) {
            try {
                reply(connection.getOutputStream(), "400 Bad Request", "");
            } catch (IOException disconnected) {
                // The browser may have canceled a readiness request.
            }
            return false;
        }
    }

    private boolean handleRequest(Socket connection, Path destination, long deadline) throws IOException {
        InputStream input = new BufferedInputStream(connection.getInputStream());
        OutputStream output = connection.getOutputStream();
        String[] request = line(input, deadline).split(" ", -1);
        if (request.length != 3 || !request[2].equals("HTTP/1.1")) throw new InvalidRequest();
        Map<String, String> headers = new HashMap<>();
        for (int count = 0; ; count++) {
            String header = line(input, deadline);
            if (header.isEmpty()) break;
            int separator = header.indexOf(':');
            if (count >= 32 || separator < 1) throw new InvalidRequest();
            String name = header.substring(0, separator).toLowerCase(Locale.ROOT);
            if (headers.putIfAbsent(name, header.substring(separator + 1).trim()) != null) {
                throw new InvalidRequest();
            }
        }

        if (request[0].equals("GET") && request[1].matches("/estado/[0-9a-f]{32}")) {
            reply(output, "200 OK", digest("estado:" + token + ":" + request[1].substring(8)));
            return false;
        }
        if (!request[0].equals("POST") || !request[1].equals("/zip")
                || !matches(headers.get("x-ztwom-proof"), digest("carga:" + token))) {
            reply(output, "404 Not Found", "");
            return false;
        }
        String length = headers.getOrDefault("content-length", "");
        if (!"application/zip".equals(headers.get("content-type")) || headers.containsKey("transfer-encoding")
                || !length.matches("[1-9][0-9]{0,8}")) throw new InvalidRequest();
        long remaining = Long.parseLong(length);
        if (remaining > MAX_BYTES) {
            reply(output, "413 Content Too Large", "");
            return false;
        }

        try (OutputStream file = Files.newOutputStream(destination)) {
            byte[] buffer = new byte[65536];
            while (remaining > 0) {
                if (System.nanoTime() >= deadline) throw new SocketTimeoutException();
                int read = input.read(buffer, 0, (int) Math.min(buffer.length, remaining));
                if (read < 0) throw new IOException("El ZIP llegó incompleto.");
                file.write(buffer, 0, read);
                remaining -= read;
            }
        }
        try {
            reply(output, "201 Created", "");
        } catch (IOException disconnected) {
            // The complete ZIP is already staged even if Firefox stopped reading the response.
        }
        return true;
    }

    private static boolean matches(String received, String expected) {
        return received != null && received.length() == expected.length()
            && MessageDigest.isEqual(received.getBytes(StandardCharsets.US_ASCII),
                expected.getBytes(StandardCharsets.US_ASCII));
    }

    private static String digest(String text) {
        try {
            byte[] bytes = MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.US_ASCII));
            char[] result = new char[bytes.length * 2];
            for (int i = 0; i < bytes.length; i++) {
                int value = bytes[i] & 255;
                result[i * 2] = HEX[value >>> 4];
                result[i * 2 + 1] = HEX[value & 15];
            }
            return new String(result);
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }

    private static String line(InputStream input, long deadline) throws IOException {
        StringBuilder result = new StringBuilder();
        while (result.length() < 1024 && System.nanoTime() < deadline) {
            int value = input.read();
            if (value == '\r' && input.read() == '\n') return result.toString();
            if (value < 32 || value > 126) break;
            result.append((char) value);
        }
        throw new InvalidRequest();
    }

    private static void reply(OutputStream output, String status, String body) throws IOException {
        output.write(("HTTP/1.1 " + status + "\r\nContent-Type: text/plain\r\nCache-Control: no-store"
            + "\r\nConnection: close\r\nContent-Length: " + body.length()
            + "\r\n\r\n" + body).getBytes(StandardCharsets.US_ASCII));
        output.flush();
    }

    @Override public void close() {
        try {
            listener.close();
        } catch (IOException ignored) {}
        Socket connection = active;
        if (connection != null) {
            try {
                connection.close();
            } catch (IOException ignored) {}
        }
    }

    private static final class InvalidRequest extends IOException {}
}
