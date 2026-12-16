package io.github.mirandamejia02.ztwom;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

public final class BotService extends Service {
    static final String STOP = "io.github.mirandamejia02.ztwom.STOP";
    private static final String CHANNEL = "ztwom-bot";
    private static final String RUNTIME_MARKER = ".preparado-022-pinterest-album";
    private static final int NOTIFICATION_ID = 1;
    record State(String message, String code, boolean running, boolean connected) {}
    static volatile State state = new State("Detenido", "", false, false);

    private final Object processLock = new Object();
    private Process process;
    private volatile boolean stopRequested;
    private Thread worker;
    private String connectionFailure;
    private String pairingFailure;
    private volatile boolean connected;
    private long startedAt;

    @Override public void onCreate() {
        super.onCreate();
        var channel = new NotificationChannel(CHANNEL, "Bot de ZtwoM", NotificationManager.IMPORTANCE_LOW);
        getSystemService(NotificationManager.class).createNotificationChannel(channel);
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || STOP.equals(intent.getAction())) {
            requestStop();
            if (worker == null) stopSelf(startId);
            return START_NOT_STICKY;
        }
        if (worker != null) return START_NOT_STICKY;
        startForeground(NOTIFICATION_ID, notification("Iniciando…"));
        String number = intent.getStringExtra("phone");
        if (number == null || !number.matches("[1-9]\\d{6,14}")) {
            state = new State("Revisá tu número", "", false, false);
            stopSelf(startId);
            return START_NOT_STICKY;
        }
        state = new State("Iniciando…", "", true, false);
        startedAt = SystemClock.elapsedRealtime();
        worker = new Thread(() -> runBot(number), "ztwom-bot");
        worker.start();
        return START_NOT_STICKY;
    }

    private void runBot(String number) {
        String outcome = "El bot se detuvo. Tocá Iniciar para reintentar.";
        try {
            File nativeDir = new File(getApplicationInfo().nativeLibraryDir);
            File node = new File(nativeDir, "libztwom_node.so");
            if (!node.canExecute()) {
                outcome = "Este APK no incluye el motor para tu dispositivo.";
                return;
            }
            File runtime = new File(getCodeCacheDir(), "motor");
            if (!new File(runtime, RUNTIME_MARKER).isFile() && !stopRequested) {
                update("Preparando el motor por primera vez…", "");
            }
            unpackBot(runtime);
            if (stopRequested) return;
            SharedZipProvider.deleteExpired(new File(getCacheDir(), "zip-en-tramite"));
            SharedZipProvider.deleteExpired(SharedZipProvider.directory(getCacheDir()));
            File data = new File(getNoBackupFilesDir(), number);
            Files.createDirectories(data.toPath());
            File temporary = new File(getCacheDir(), "conversiones");
            Files.createDirectories(temporary.toPath());

            // El motor de Termux espera su propio almacén de CA. El APK usa las CA de Node.
            ProcessBuilder command = new ProcessBuilder(node.getPath(), "--use-bundled-ca", new File(runtime, "index.js").getPath(),
                "--codigo", "--usar-numero-admin").directory(runtime).redirectErrorStream(true);
            var environment = command.environment();
            environment.put("WA_ADMIN_NUMBER", number);
            environment.put("ZTWOM_DATA_DIR", data.getPath());
            environment.put("LD_LIBRARY_PATH", nativeDir.getPath());
            environment.put("TMPDIR", temporary.getPath());
            environment.put("HOME", data.getPath());
            environment.put("ZTWOM_FFMPEG", new File(nativeDir, "libztwom_ffmpeg.so").getPath());
            environment.put("ZTWOM_FFPROBE", new File(nativeDir, "libztwom_ffprobe.so").getPath());
            File pythonHome = new File(runtime, "python");
            environment.put("ZTWOM_PYTHON", new File(nativeDir, "libztwom_python.so").getPath());
            environment.put("ZTWOM_YTDLP", new File(runtime, "yt-dlp").getPath());
            environment.put("PYTHONHOME", pythonHome.getPath());
            environment.put("SSL_CERT_FILE", new File(pythonHome, "cert.pem").getPath());
            environment.put("ZTWOM_ANDROID_MEDIA", "1");

            Process running;
            synchronized (processLock) {
                if (stopRequested) return;
                update("Conectando con WhatsApp…", "");
                android.util.Log.i("ZtwoM", "Motor preparado en " + (SystemClock.elapsedRealtime() - startedAt) + " ms");
                running = command.start();
                process = running;
            }
            try (var lines = new BufferedReader(new InputStreamReader(running.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = lines.readLine()) != null) {
                    if (!stopRequested) consume(line);
                }
            }
            int exitCode = running.waitFor();
            if (pairingFailure != null) {
                outcome = pairingFailure;
            } else if (connectionFailure != null) {
                outcome = connectionFailure;
            } else if (exitCode != 0 && !stopRequested) {
                outcome = "El motor se cerró (" + exitCode + "). Tocá Iniciar para reintentar.";
                android.util.Log.w("ZtwoM", "El motor cerró con código " + exitCode);
            }
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
        } catch (IOException error) {
            outcome = "No se pudo iniciar el motor en este dispositivo.";
            if (!stopRequested) android.util.Log.w("ZtwoM", "Error de inicio o lectura del motor");
        } finally {
            synchronized (processLock) {
                if (process != null && process.isAlive()) process.destroy();
                process = null;
            }
            String result = outcome;
            new Handler(Looper.getMainLooper()).post(() -> {
                state = new State(stopRequested ? "Detenido" : result, "", false, false);
                stopSelf();
            });
        }
    }

    private void consume(String line) {
        String prefix = "Código de vinculación: ";
        if (line.startsWith(prefix)) {
            String code = line.substring(prefix.length());
            if (code.matches("[A-Z0-9]{4}-[A-Z0-9]{4}")) {
                connectionFailure = null;
                pairingFailure = null;
                update("Vinculá WhatsApp", code);
            }
        } else if (line.equals("Bot conectado.")) {
            if (!connected) {
                android.util.Log.i("ZtwoM", "WhatsApp listo en " + (SystemClock.elapsedRealtime() - startedAt) + " ms");
            }
            connected = true;
            connectionFailure = null;
            pairingFailure = null;
            update("Conectado", "");
        } else if (line.equals("Bot sincronizando pendientes.")) {
            update("Recibiendo mensajes pendientes de WhatsApp…", "");
        } else if (line.startsWith("WhatsApp aceptó")) {
            update("Abriendo la sesión…", "");
        } else if (line.equals("Bot conectado. Sincronización pendiente.")) {
            connected = true;
            update("Conectado. Sincronización pendiente…", "");
        } else if (line.matches("Reconectando en [0-9]{1,2} s[.]")) {
            connected = false;
            startedAt = SystemClock.elapsedRealtime();
            update(line, "");
        } else if (line.matches("WhatsApp cerró la conexión( antes de mostrar el código)?( \\(\\d{3}\\))?\\.")) {
            connected = false;
            connectionFailure = line;
            if (pairingFailure == null) update(line, "");
        } else if (line.matches("No se pudo solicitar el código de vinculación( \\(\\d{3}\\))?\\.")) {
            pairingFailure = line;
            update(line, "");
        } else if (connected && line.startsWith("Android video: ")) {
            String stage = line.substring("Android video: ".length());
            if (stage.matches("error de envio \\((tiempo agotado|conexión al servidor|servidor multimedia|envío a WhatsApp|HTTP [45]\\d{2})\\)")) {
                update("Conectado. Falló el sticker " + stage.substring("error de envio ".length()) + ".", "");
                return;
            }
            if (stage.matches("tanda [0-9]{1,3}/[0-9]{1,3}")) {
                update("Importando " + stage, "");
                return;
            }
            if (stage.matches("enviados [0-9]{1,3}")) {
                update("Stickers enviados " + stage.substring(9), "");
                return;
            }
            String status = switch (stage) {
                case "pausa" -> "Cola pausada. Usá /seguir para reanudar.";
                case "espera" -> "Procesando. Hay otro pedido en espera.";
                case "reanudando" -> "Reanudando la cola…";
                case "album" -> "Preparando stickers del álbum…";
                case "error de album" -> "Conectado. Se interrumpió el lote de fotos.";
                case "zip" -> "Descargando ZIP…";
                case "error de zip" -> "Conectado. Se interrumpió la importación.";
                case "error de subida" -> "Conectado. Subida fallida. Revisá el aviso en el chat.";
                case "descarga" -> "Descargando video…";
                case "envio de video" -> "Enviando video a WhatsApp…";
                case "envio de foto" -> "Enviando foto a WhatsApp…";
                case "conversion" -> "Convirtiendo video…";
                case "envio" -> "Enviando sticker…";
                case "envio con audio" -> "Enviando sticker con audio…";
                case "listo" -> "Conectado";
                case "error de descarga" -> "Conectado. Falló la descarga del video.";
                case "error de envio de video" -> "Conectado. Falló el envío del video.";
                case "error de envio de foto" -> "Conectado. Falló el envío de la foto.";
                case "error de conversion" -> "Conectado. Falló la conversión.";
                default -> null;
            };
            if (status != null) update(status, "");
        }
    }

    private void unpackBot(File runtime) throws IOException {
        File marker = new File(runtime, RUNTIME_MARKER);
        if (marker.isFile()) return;
        Files.createDirectories(runtime.toPath());
        var assets = Arrays.asList(getAssets().list(""));
        String python = Arrays.stream(Build.SUPPORTED_ABIS)
            .map(abi -> "python-" + abi + ".zip")
            .filter(assets::contains)
            .findFirst()
            .orElseThrow(() -> new IOException("Falta el descargador para este dispositivo."));
        unpackArchive(runtime, "bot.zip");
        if (stopRequested) return;
        unpackArchive(runtime, python);
        if (stopRequested) return;
        Files.createFile(marker.toPath());
    }

    private void unpackArchive(File runtime, String asset) throws IOException {
        byte[] buffer = new byte[64 * 1024];
        try (var zip = new ZipInputStream(new BufferedInputStream(getAssets().open(asset), buffer.length))) {
            for (ZipEntry entry; (entry = zip.getNextEntry()) != null; ) {
                if (entry.isDirectory()) continue;
                var destination = runtime.toPath().resolve(entry.getName()).normalize();
                if (!destination.startsWith(runtime.toPath())) throw new IOException("Ruta de motor inválida");
                Files.createDirectories(destination.getParent());
                try (var file = Files.newOutputStream(destination)) {
                    for (int bytes; (bytes = zip.read(buffer)) != -1; ) file.write(buffer, 0, bytes);
                }
                if (stopRequested) return;
            }
        }
    }

    private void requestStop() {
        synchronized (processLock) {
            if (worker != null && state.running()) update("Deteniendo…", "");
            stopRequested = true;
            if (process != null) process.destroy();
        }
    }

    private void update(String message, String code) {
        state = new State(message, code, true, connected);
        getSystemService(NotificationManager.class).notify(NOTIFICATION_ID, notification(message));
    }

    private Notification notification(String message) {
        var open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        var stop = PendingIntent.getService(this, 1, new Intent(this, BotService.class).setAction(STOP), PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, CHANNEL).setContentTitle("ZtwoM")
            .setOnlyAlertOnce(true).setContentText(message).setSmallIcon(R.drawable.ic_ztwom).setOngoing(true)
            .setContentIntent(open).addAction(new Notification.Action.Builder(null, "Detener", stop).build()).build();
    }

    @Override public void onDestroy() {
        requestStop();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) {
        return null;
    }
}
