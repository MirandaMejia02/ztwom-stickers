package io.github.mirandamejia02.ztwom;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.view.WindowManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

public final class MainActivity extends Activity {
    private static final int BG = Color.rgb(17, 24, 22);
    private static final int CARD = Color.rgb(28, 39, 35);
    private static final int LIGHT = Color.rgb(236, 245, 240);
    private static final int MUTED = Color.rgb(179, 199, 188);
    private static final int MINT = Color.rgb(165, 240, 193);
    private final Handler handler = new Handler(Looper.getMainLooper());
    private EditText phone;
    private TextView state;
    private TextView pairing;
    private TextView hint;
    private Button start;
    private Button stop;
    private BotService.State rendered;

    private final Runnable refresh = new Runnable() {
        @Override public void run() {
            BotService.State snapshot = BotService.state;
            if (snapshot != rendered) {
                rendered = snapshot;
                state.setText(snapshot.message());
                // Protege el código también en la vista de aplicaciones recientes.
                if (!snapshot.code().isEmpty()) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                pairing.setText(snapshot.code());
                if (snapshot.code().isEmpty()) getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
                pairing.setVisibility(snapshot.code().isEmpty() ? View.GONE : View.VISIBLE);
                hint.setVisibility(pairing.getVisibility());
                start.setEnabled(!snapshot.running());
                stop.setEnabled(snapshot.running());
                phone.setEnabled(!snapshot.running());
            }
            handler.postDelayed(this, 300);
        }
    };

    @Override public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(BG);
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setPadding(dp(24), dp(28), dp(24), dp(24));
        page.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                var bars = insets.getInsets(android.view.WindowInsets.Type.systemBars());
                view.setPadding(dp(24) + bars.left, dp(28) + bars.top,
                    dp(24) + bars.right, dp(24) + bars.bottom);
            }
            return insets;
        });
        scroll.addView(page);
        setContentView(scroll);

        add(page, text("ZtwoM", 40, LIGHT, true), 0);
        add(page, text("Alojá el bot de stickers en este teléfono.", 16, MUTED, false), 6);

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(20), dp(20), dp(20), dp(20));
        card.setBackground(background(CARD, 20));
        add(page, card, 27);
        add(card, text("Estado del bot", 14, MUTED, false), 0);
        state = text("", 23, LIGHT, true);
        state.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        add(card, state, 4);
        pairing = text("", 29, MINT, true);
        pairing.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        add(card, pairing, 19);
        hint = text("En WhatsApp, abrí Dispositivos vinculados → Vincular con el número de teléfono.", 14, MUTED, false);
        add(card, hint, 8);

        add(page, text("Tu número de WhatsApp", 16, LIGHT, true), 26);
        phone = new EditText(this);
        phone.setSingleLine();
        phone.setInputType(InputType.TYPE_CLASS_PHONE);
        phone.setTextColor(LIGHT);
        phone.setHintTextColor(MUTED);
        phone.setBackgroundTintList(ColorStateList.valueOf(MUTED));
        phone.setHint("+503 7000 0000");
        phone.setText(getPreferences(MODE_PRIVATE).getString("phone", ""));
        add(page, phone, 4);

        start = new Button(this);
        start.setText("Iniciar bot");
        start.setBackgroundTintList(ColorStateList.valueOf(MINT));
        start.setTextColor(BG);
        start.setOnClickListener(view -> startBot());
        add(page, start, 15);
        stop = new Button(this);
        stop.setText("Detener bot");
        stop.setBackgroundTintList(ColorStateList.valueOf(CARD));
        stop.setTextColor(LIGHT);
        stop.setOnClickListener(view -> startService(new Intent(this, BotService.class).setAction(BotService.STOP)));
        add(page, stop, 5);
        add(page, text("Detener el bot conserva la sesión en este teléfono. Para cerrarla, usá Dispositivos vinculados en WhatsApp.", 14, MUTED, false), 18);
        Button privacy = new Button(this);
        privacy.setText("Privacidad y datos");
        privacy.setAllCaps(false);
        privacy.setBackgroundTintList(ColorStateList.valueOf(CARD));
        privacy.setTextColor(MINT);
        privacy.setOnClickListener(view -> new AlertDialog.Builder(this)
            .setTitle("Qué pasa con tus datos")
            .setMessage("ZtwoM usa Baileys, una conexión no oficial. La sesión vinculada puede recibir mensajes antes de que el bot filtre los chats activados.\n\n"
                + "El número, las claves de sesión y los chats activados se guardan en este teléfono. Las conversiones usan archivos temporales. Los enlaces recientes se recuerdan hasta 15 minutos.\n\n"
                + "Los mensajes se envían por WhatsApp. Al descargar enlaces, tu teléfono contacta a las plataformas y sus servidores de contenido. Los demás participantes del chat ven el resultado.\n\n"
                + "Para quitar el acceso, cerrá la sesión desde WhatsApp → Dispositivos vinculados. Después, para quitar los datos locales de todas las cuentas, borrá el almacenamiento de ZtwoM en Ajustes. Eso requiere volver a vincular.")
            .setPositiveButton("Entendido", null)
            .show());
        add(page, privacy, 10);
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
        handler.post(refresh);
    }

    @Override protected void onStop() {
        handler.removeCallbacks(refresh);
        super.onStop();
    }

    private TextView text(String content, int size, int color, boolean bold) {
        TextView label = new TextView(this);
        label.setText(content);
        label.setTextSize(size);
        label.setTextColor(color);
        if (bold) label.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return label;
    }

    private GradientDrawable background(int color, int radius) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(color);
        drawable.setCornerRadius(dp(radius));
        return drawable;
    }

    private void add(LinearLayout parent, View view, int top) {
        var params = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.topMargin = dp(top);
        parent.addView(view, params);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
