package io.github.mirandamejia02.ztwom;

import android.Manifest;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

public final class MainActivity extends Screen {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private EditText phone;
    private LinearLayout account, link, action;
    private TextView title, detail, pairing, actionLabel, updateInfo;
    private View dot;
    private BotService.State rendered;
    private Updates.State lastUpdate;

    @Override public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        var page = page();
        var header = row();
        header.addView(icon(R.drawable.brand, 38));
        var name = label("ZtwoM", 26, LIGHT, true);
        name.setLetterSpacing(-.04f);
        expand(header, name, 10);
        var version = label(Updates.version(this).replace("-alpha", "  ALFA"), 12, MINT, true);
        version.setBackground(rounded(0xFF183630, 20));
        version.setPadding(dp(12), dp(7), dp(12), dp(7));
        header.addView(version);
        add(page, header, 0);

        var panel = card(page);
        var hero = row();
        var status = column();
        var line = row();
        dot = new View(this);
        line.addView(dot, dp(9), dp(9));
        expand(line, section("ESTADO DEL BOT"), 8);
        add(status, line, 0);
        title = label("", 27, LIGHT, true);
        title.setLetterSpacing(-.035f);
        add(status, title, 9);
        expand(hero, status, 0);
        int artSize = getResources().getConfiguration().screenWidthDp < 380
            || getResources().getConfiguration().fontScale > 1.15f ? 76 : 106;
        hero.addView(icon(R.drawable.sticker, artSize));
        add(panel, hero, 0);
        detail = label("", 15, MUTED, false);
        detail.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        add(panel, detail, 6);

        account = column();
        var numberLabel = label("Número de WhatsApp", 14, LIGHT, true);
        add(account, numberLabel, 0);
        phone = new EditText(this);
        phone.setId(R.id.number);
        numberLabel.setLabelFor(phone.getId());
        phone.setSingleLine();
        phone.setInputType(InputType.TYPE_CLASS_PHONE);
        phone.setTextSize(17);
        phone.setTextColor(LIGHT);
        phone.setHintTextColor(MUTED);
        var field = rounded(0xFF101C1D, 14);
        field.setStroke(dp(1), 0xFF38504C);
        phone.setBackground(field);
        phone.setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.ic_phone, 0, 0, 0);
        phone.setCompoundDrawablePadding(dp(10));
        phone.setPadding(dp(14), dp(14), dp(14), dp(14));
        phone.setHint("+503 7000 0000");
        phone.setText(getPreferences(MODE_PRIVATE).getString("phone", ""));
        add(account, phone, 9);
        add(panel, account, 21);

        link = column();
        pairing = label("", 26, MINT, true);
        pairing.setLetterSpacing(.09f);
        pairing.setGravity(Gravity.CENTER);
        pairing.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        pairing.setSaveEnabled(false);
        pairing.setBackground(rounded(BG, 14));
        pairing.setPadding(dp(6), dp(14), dp(6), dp(14));
        add(link, pairing, 0);
        add(link, label("En WhatsApp, abrí Dispositivos vinculados → Vincular con el número de teléfono. Mantené el código en privado.", 14, MUTED, false), 10);
        add(panel, link, 14);
        action = row();
        action.setGravity(Gravity.CENTER);
        action.setMinimumHeight(dp(54));
        action.setPadding(dp(12), dp(10), dp(12), dp(10));
        action.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
        action.setFocusable(true);
        action.addView(icon(R.drawable.ic_play, 21));
        actionLabel = label("", 17, BG, true);
        actionLabel.setPadding(dp(8), 0, 0, 0);
        action.addView(actionLabel);
        action.setOnClickListener(v -> {
            if (BotService.state.running()) startService(new Intent(this, BotService.class).setAction(BotService.STOP));
            else startBot();
        });
        add(panel, action, 17);
        add(page, section("HERRAMIENTAS"), 28);
        var menu = column();
        menu.setBackground(rounded(CARD, 22));
        add(page, menu, 12);
        menuItem(menu, R.drawable.ic_book, "Guía de comandos", "Audio, stickers y cola", v -> guide());
        updateInfo = menuItem(menu, R.drawable.ic_download, "Actualizaciones", "Buscar en GitHub",
            v -> startActivity(new Intent(this, UpdateActivity.class)));
        menuItem(menu, R.drawable.ic_shield, "Privacidad y datos", "Sesión y permisos", v -> privacy());
        var footer = row();
        footer.setGravity(Gravity.CENTER);
        var lock = icon(R.drawable.ic_lock, 15);
        lock.setColorFilter(MUTED);
        footer.addView(lock);
        var note = label("Sesión guardada en este teléfono", 13, MUTED, false);
        note.setPadding(dp(7), 0, 0, 0);
        footer.addView(note);
        add(page, footer, 23);
        render(BotService.state);
    }

    private TextView menuItem(LinearLayout menu, int res, String text, String subtitle, View.OnClickListener action) {
        if (menu.getChildCount() != 0) {
            var divider = new View(this);
            divider.setBackgroundColor(LINE);
            var params = new LinearLayout.LayoutParams(-1, dp(1));
            params.setMarginStart(dp(66));
            params.setMarginEnd(dp(18));
            menu.addView(divider, params);
        }
        var item = row();
        item.setBackground(touch(0, 20));
        item.setPadding(dp(15), dp(16), dp(15), dp(16));
        var glyph = icon(res, 39);
        glyph.setBackground(rounded(0xFF213A36, 13));
        glyph.setPadding(dp(9), dp(9), dp(9), dp(9));
        item.addView(glyph);
        var labels = column();
        add(labels, label(text, 16, LIGHT, true), 0);
        var info = label(subtitle, 13, MUTED, false);
        add(labels, info, 4);
        expand(item, labels, 13);
        var next = icon(R.drawable.ic_right, 20);
        next.setColorFilter(MUTED);
        item.addView(next);
        item.setFocusable(true);
        item.setOnClickListener(action);
        add(menu, item, 0);
        return info;
    }

    private void render(BotService.State s) {
        rendered = s;
        boolean code = !s.code().isEmpty();
        boolean stopping = s.message().equals("Deteniendo…");
        boolean ready = s.connected() && !stopping;
        title.setText(!s.running() ? "Detenido" : stopping ? "Deteniendo" : code ? "Vincular" : ready ? "Conectado" : "Conectando");
        dot.setBackground(rounded(ready ? MINT : s.running() ? 0xFFFFD478 : MUTED, 8));
        detail.setText(s.message().equals("Detenido") ? "Ingresá tu número con el código de país para iniciar el bot."
            : s.message().equals("Conectado") ? "Listo para recibir comandos en tus chats activos."
            : code ? "Usá este código para vincular WhatsApp." : s.message());
        account.setVisibility(s.running() ? View.GONE : View.VISIBLE);
        if (code) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        pairing.setText(s.code());
        link.setVisibility(code ? View.VISIBLE : View.GONE);
        if (!code) getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        action.setBackground(touch(s.running() ? PEACH : MINT, 15));
        ((android.widget.ImageView) action.getChildAt(0)).setImageResource(s.running() ? R.drawable.ic_stop : R.drawable.ic_play);
        actionLabel.setText(s.running() ? "Detener bot" : "Iniciar bot");
        action.setEnabled(!stopping);
        action.setAlpha(stopping ? .55f : 1f);
    }

    private final Runnable refresh = new Runnable() {
        @Override public void run() {
            var bot = BotService.state;
            if (bot != rendered) render(bot);
            var u = Updates.state;
            if (u != lastUpdate) {
                lastUpdate = u;
                updateInfo.setText(switch (u.phase()) {
                    case AVAILABLE -> "Disponible " + u.release().version();
                    case READY -> "Lista para instalar";
                    case DOWNLOADING -> "Descargando · " + u.progress() + " %";
                    case CURRENT -> "Estás al día";
                    case CHECKING -> "Buscando en GitHub…";
                    case ERROR -> "Volver a buscar en GitHub";
                    default -> "Buscar en GitHub";
                });
                updateInfo.setTextColor(u.release() == null ? MUTED : MINT);
            }
            handler.postDelayed(this, 300);
        }
    };

    private void guide() {
        new AlertDialog.Builder(this).setTitle("Guía de comandos")
            .setMessage("Escribí /activar desde la cuenta vinculada en el chat que querés usar.\n\n"
                + "Audio\nRespondé a un video o enlace con /audio mp3 para recibir la pista completa (hasta 25 MB). /audio devuelve M4A de hasta 45 segundos. Para un recorte de 16 segundos usá /audio mp3 04-20.\n\n"
                + "Foto con sonido\nEscribí /stickersonido 04-20 y el enlace de YouTube en el pie de la foto. También podés responder al audio con una foto y /stickersonido.\n\n"
                + "Stickers\nRespondé a una foto o video con /sticker. Para convertir un sticker animado en GIF, respondé con /gif.\n\n"
                + "Álbumes\nEnviá hasta 100 fotos recortadas con el bot conectado. Respondé a tu álbum o a una foto del lote con /lotesticker en los próximos 15 minutos. Hay una pausa de 30 segundos cada 30 stickers.\n\n"
                + "Pinterest\nPegá un pin público junto a /descargar, /descargar original, /sticker, /stickersonido, /gif o /audio mp3. También podés responder al enlace.\n\n"
                + "Cola\n/estado muestra los pedidos. /pausar, /seguir y /detener controlan la cola. Detener el bot desde la app conserva la sesión.")
            .setPositiveButton("Entendido", null).show();
    }

    private void privacy() {
        new AlertDialog.Builder(this)
            .setTitle("Qué pasa con tus datos")
            .setMessage("ZtwoM usa Baileys, una conexión no oficial. La sesión vinculada puede recibir mensajes antes de que el bot filtre los chats activados.\n\n"
                + "El número, las claves de sesión y los chats activados se guardan en este teléfono. Las conversiones usan archivos temporales. Los enlaces y las referencias de álbumes se recuerdan en memoria hasta 15 minutos. Las fotos del lote se descargan solo cuando su autor lo pide.\n\n"
                + "Los mensajes se envían por WhatsApp. Al descargar enlaces, tu teléfono contacta a las plataformas y sus servidores de contenido. Los demás participantes del chat ven el resultado.\n\n"
                + "Si buscás actualizaciones, se consulta GitHub sin enviar tu número ni los chats. Podés desactivar la búsqueda automática en Actualizaciones.\n\n"
                + "Para quitar el acceso, cerrá la sesión desde WhatsApp → Dispositivos vinculados. Después, para quitar los datos locales de todas las cuentas, borrá el almacenamiento de ZtwoM en Ajustes. Eso requiere volver a vincular.")
            .setPositiveButton("Entendido", null)
            .show();
    }

    private void startBot() {
        String number = phone.getText().toString().trim().replaceAll("[\\s()+-]", "");
        if (!number.matches("[1-9]\\d{6,14}")) {
            phone.setError("Ingresá el número con el código de país.");
            return;
        }
        getPreferences(MODE_PRIVATE).edit().putString("phone", number).apply();
        if (Build.VERSION.SDK_INT >= 33 && !getPreferences(MODE_PRIVATE).getBoolean("askedNotification", false)
            && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            getPreferences(MODE_PRIVATE).edit().putBoolean("askedNotification", true).apply();
            requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 1);
        }
        startForegroundService(new Intent(this, BotService.class).putExtra("phone", number));
    }

    @Override protected void onStart() {
        super.onStart();
        Updates.onOpen(this);
        handler.post(refresh);
    }

    @Override protected void onStop() {
        handler.removeCallbacks(refresh);
        super.onStop();
    }
}
