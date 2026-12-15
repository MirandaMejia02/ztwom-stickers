package io.github.mirandamejia02.ztwom;

import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.View;
import android.widget.Button;
import android.widget.ProgressBar;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

public final class UpdateActivity extends Screen {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private Updates.State last;
    private TextView detail;
    private Button action;
    private Button discard;
    private ProgressBar progress;

    @Override public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        var page = page();
        var header = row();
        var back = icon(R.drawable.ic_back, 48);
        back.setPadding(dp(12), dp(12), dp(12), dp(12));
        back.setBackground(touch(CARD, 24));
        back.setContentDescription("Volver");
        back.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
        back.setFocusable(true);
        back.setOnClickListener(v -> finish());
        header.addView(back);
        expand(header, label("Actualizaciones", 24, LIGHT, true), 12);
        add(page, header, 0);

        var panel = card(page);
        add(panel, section("VERSIÓN INSTALADA"), 5);
        add(panel, label("ZtwoM " + Updates.version(this), 23, LIGHT, true), 9);
        detail = label("", 15, MUTED, false);
        add(panel, detail, 14);
        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        add(panel, progress, 12);
        action = button("Buscar en GitHub", true, v -> act());
        add(panel, action, 18);
        discard = button("Descartar descarga", false, v -> Updates.cancel());
        add(panel, discard, 8);

        var prefs = getSharedPreferences(Updates.PREFS, MODE_PRIVATE);
        var auto = new Switch(this);
        auto.setText("Búsqueda automática");
        auto.setTextSize(17);
        auto.setTextColor(LIGHT);
        auto.setMinHeight(dp(50));
        auto.setSwitchPadding(dp(10));
        auto.setChecked(prefs.getBoolean("automatic", false));
        auto.setOnCheckedChangeListener((button, checked) -> {
            prefs.edit().putBoolean("automatic", checked).apply();
            if (checked) Updates.onOpen(this);
        });
        add(page, auto, 21);
        add(page, label("Al abrir ZtwoM, consultá GitHub como máximo una vez al día. La descarga y la instalación requieren tu confirmación.", 14, MUTED, false), 3);
        add(page, section("ORIGEN Y SEGURIDAD"), 28);
        add(page, label("MirandaMejia02 / ztwom-stickers", 16, LIGHT, true), 10);
        add(page, label("Se incluyen versiones alfa. ZtwoM comprueba la huella SHA-256, la firma y la versión del APK. La consulta a GitHub no incluye tu número ni tus chats.", 14, MUTED, false), 9);
        add(page, button("Ver publicaciones en GitHub", false, v ->
            open(new Intent(Intent.ACTION_VIEW, Uri.parse(GithubReleases.PAGE)))), 18);
    }

    private void act() {
        var s = Updates.state;
        if (s != last) return;
        switch (s.phase()) {
            case AVAILABLE -> Updates.download(this);
            case DOWNLOADING -> Updates.cancel();
            case READY -> install(s);
            case CHECKING -> { }
            default -> Updates.check(this);
        }
    }

    private void install(Updates.State s) {
        if (!s.file().isFile() || s.file().length() != s.release().size()) {
            Updates.cancel();
            Toast.makeText(this, "Volvé a descargar la actualización.", Toast.LENGTH_LONG).show();
            return;
        }
        if (BotService.state.running()) {
            new AlertDialog.Builder(this).setTitle("El bot sigue activo")
                .setMessage("Para evitar interrumpir pedidos, volvé al inicio y detené el bot antes de instalar. Se conserva la sesión.")
                .setPositiveButton("Volver al inicio", (d, w) -> finish())
                .setNegativeButton("Cancelar", null).show();
            return;
        }
        if (!getPackageManager().canRequestPackageInstalls()) {
            new AlertDialog.Builder(this).setTitle("Permitir instalaciones de ZtwoM")
                .setMessage("En Ajustes, permití instalar aplicaciones desde ZtwoM. Después volvé y tocá Instalar. Podés quitar el permiso al terminar.")
                .setPositiveButton("Abrir ajustes", (d, w) -> open(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getPackageName()))))
                .setNegativeButton("Cancelar", null).show();
            return;
        }
        open(new Intent(Intent.ACTION_VIEW)
            .setDataAndType(UpdateProvider.uri(getPackageName(), s.file()), UpdateProvider.MIME)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
    }

    private void open(Intent intent) {
        try {
            startActivity(intent);
        } catch (ActivityNotFoundException | SecurityException e) {
            Toast.makeText(this, "Android no pudo abrir esta opción. Revisá los permisos.", Toast.LENGTH_LONG).show();
        }
    }

    private final Runnable refresh = new Runnable() {
        @Override public void run() {
            var s = Updates.state;
            if (last != s) {
                last = s;
                detail.setText(s.detail());
                detail.setTextColor(s.phase() == Updates.Phase.ERROR ? PEACH : MUTED);
                boolean downloading = s.phase() == Updates.Phase.DOWNLOADING;
                boolean checking = s.phase() == Updates.Phase.CHECKING;
                discard.setVisibility(s.phase() == Updates.Phase.READY ? View.VISIBLE : View.GONE);
                progress.setVisibility(downloading || checking ? View.VISIBLE : View.GONE);
                progress.setIndeterminate(checking);
                progress.setProgress(s.progress());
                action.setText(switch (s.phase()) {
                    case AVAILABLE -> "Descargar actualización";
                    case READY -> "Instalar";
                    case CHECKING -> "Buscando…";
                    case DOWNLOADING -> "Cancelar descarga";
                    case ERROR -> "Reintentar";
                    default -> "Buscar en GitHub";
                });
                action.setEnabled(!checking);
                action.setAlpha(checking ? .6f : 1f);
            }
            handler.postDelayed(this, 250);
        }
    };

    @Override protected void onStart() {
        super.onStart();
        handler.post(refresh);
    }

    @Override protected void onStop() {
        handler.removeCallbacks(refresh);
        super.onStop();
    }
}
