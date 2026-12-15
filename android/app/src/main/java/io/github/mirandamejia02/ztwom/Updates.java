package io.github.mirandamejia02.ztwom;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Build;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InterruptedIOException;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.concurrent.TimeUnit;

final class Updates {
    enum Phase { IDLE, CHECKING, CURRENT, AVAILABLE, DOWNLOADING, READY, ERROR }
    record State(Phase phase, String detail, GithubReleases.Release release, int progress, File file) {}
    static volatile State state = new State(Phase.IDLE, "Consultá si hay una nueva versión en GitHub.", null, 0, null);
    private static volatile boolean cancelled;
    static final String PREFS = "updates";
    private static final long DAY = TimeUnit.DAYS.toMillis(1);

    static String version(Context context) {
        try {
            return context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException e) {
            throw new IllegalStateException(e);
        }
    }

    static File directory(Context context) { return new File(context.getCacheDir(), "updates"); }

    static synchronized void onOpen(Context context) {
        var prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        long since = System.currentTimeMillis() - prefs.getLong("checked", 0);
        if (state.phase == Phase.IDLE) {
            File[] files = directory(context).listFiles();
            if (files != null) for (File file : files) file.delete();
        }
        if (prefs.getBoolean("automatic", false) && (since < 0 || since >= DAY)) check(context);
    }

    static synchronized void check(Context context) {
        if (state.phase == Phase.CHECKING || state.phase == Phase.DOWNLOADING || state.phase == Phase.READY) return;
        Context app = context.getApplicationContext();
        app.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putLong("checked", System.currentTimeMillis()).apply();
        state = new State(Phase.CHECKING, "Consultando GitHub…", null, 0, null);
        new Thread(() -> {
            try {
                var latest = GithubReleases.latest();
                if (GithubReleases.compare(latest.version(), version(app)) <= 0) {
                    state = new State(Phase.CURRENT, "No hay una versión más reciente en GitHub.", null, 0, null);
                } else if (!Arrays.asList(Build.SUPPORTED_ABIS).contains("arm64-v8a")) {
                    error("La versión publicada solo está disponible para ARM64.");
                } else {
                    available(latest);
                }
            } catch (GithubReleases.RateLimit e) {
                error("GitHub limitó las consultas. Probá más tarde.");
            } catch (Exception e) {
                error("No se pudo verificar la versión en GitHub. Revisá tu conexión y probá de nuevo.");
            }
        }, "ztwom-check").start();
    }

    private static void error(String text) {
        state = new State(Phase.ERROR, text, null, 0, null);
    }

    private static void available(GithubReleases.Release release) {
        state = new State(Phase.AVAILABLE, "Versión " + release.version() + " · " +
            (release.size() + 999999) / 1000000 + " MB\nSe verificará la descarga antes de instalar.", release, 0, null);
    }

    static synchronized void cancel() {
        if (state.phase == Phase.DOWNLOADING) cancelled = true;
        if (state.phase == Phase.READY) {
            state.file.delete();
            available(state.release);
        }
    }

    static synchronized void download(Context context) {
        if (state.phase != Phase.AVAILABLE) return;
        var release = state.release;
        var app = context.getApplicationContext();
        cancelled = false;
        progress(release, 0);
        new Thread(() -> {
            File tmp = null;
            try {
                var dir = directory(app);
                Files.createDirectories(dir.toPath());
                if (dir.getUsableSpace() < release.size() + 1024 * 1024) {
                    error("Falta espacio para descargar la actualización.");
                    return;
                }
                tmp = File.createTempFile("ztwom-", ".apk", dir);
                try (var out = new FileOutputStream(tmp)) {
                    GithubReleases.download(release, out, percent -> {
                        if (cancelled) throw new InterruptedIOException();
                        if (percent != state.progress) progress(release, percent);
                    });
                }
                verify(app, tmp, release);
                synchronized (Updates.class) {
                    if (cancelled) throw new InterruptedIOException();
                    state = new State(Phase.READY, "Versión " + release.version()
                        + " verificada. Android te pedirá confirmar la instalación.", release, 100, tmp);
                    tmp = null;
                }
            } catch (SecurityException e) {
                error("El archivo, la versión o la firma no coinciden. Se descartó el APK.");
            } catch (Exception e) {
                if (cancelled) available(release);
                else error("No se pudo completar la descarga. Comprobá tu conexión y el espacio disponible.");
            } finally {
                if (tmp != null) tmp.delete();
            }
        }, "ztwom-download").start();
    }

    private static void progress(GithubReleases.Release release, int percent) {
        state = new State(Phase.DOWNLOADING, percent == 100 ? "Verificando el APK…" :
            "Descargando " + release.version() + " · " + percent + " %", release, percent, null);
    }

    @SuppressWarnings("deprecation")
    static void verify(Context app, File apk, GithubReleases.Release release) throws PackageManager.NameNotFoundException {
        var pm = app.getPackageManager();
        int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        var installed = pm.getPackageInfo(app.getPackageName(), flags);
        var candidate = pm.getPackageArchiveInfo(apk.getPath(), flags);
        if (candidate == null || !installed.packageName.equals(candidate.packageName)
            || !release.version().equals(candidate.versionName)
            || GithubReleases.compare(candidate.versionName, installed.versionName) <= 0
            || code(candidate) <= code(installed)) throw new SecurityException();
        if (Build.VERSION.SDK_INT >= 28 && (installed.signingInfo == null || candidate.signingInfo == null)) {
            throw new SecurityException();
        }
        var current = Build.VERSION.SDK_INT >= 28 ? installed.signingInfo.getApkContentsSigners() : installed.signatures;
        var next = Build.VERSION.SDK_INT >= 28 ? candidate.signingInfo.getApkContentsSigners() : candidate.signatures;
        if (current == null || current.length != 1 || !Arrays.equals(current, next)) throw new SecurityException();
    }

    @SuppressWarnings("deprecation")
    private static long code(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }
}
