package io.github.mirandamejia02.ztwom;

import android.app.Activity;
import android.content.res.ColorStateList;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

abstract class Screen extends Activity {
    static final int BG = 0xFF0B1213, CARD = 0xFF162122, LINE = 0xFF2C3B3B;
    static final int LIGHT = 0xFFF1F8F7, MUTED = 0xFFA9BCBB, MINT = 0xFF88F4C3, PEACH = 0xFFFFB9A6;

    LinearLayout page() {
        var scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(BG);
        var page = column();
        int margin = dp(20);
        page.setPadding(margin, dp(24), margin, dp(32));
        if (Build.VERSION.SDK_INT >= 30) {
            if (Build.VERSION.SDK_INT < 35) edgeToEdge();
            scroll.setOnApplyWindowInsetsListener((view, insets) -> {
                var bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return insets;
            });
        }
        scroll.addView(page);
        page.addOnLayoutChangeListener((v, l, t, r, b, oldL, oldT, oldR, oldB) -> {
            int pad = Math.max(margin, (r - l - dp(520)) / 2);
            if (pad != v.getPaddingLeft()) v.setPadding(pad, v.getPaddingTop(), pad, v.getPaddingBottom());
        });
        setContentView(scroll);
        return page;
    }

    @SuppressWarnings("deprecation")
    private void edgeToEdge() { getWindow().setDecorFitsSystemWindows(false); }

    LinearLayout column() {
        var layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        return layout;
    }

    LinearLayout row() {
        var layout = new LinearLayout(this);
        layout.setGravity(Gravity.CENTER_VERTICAL);
        return layout;
    }

    LinearLayout card(LinearLayout parent) {
        var card = column();
        var fill = new GradientDrawable(GradientDrawable.Orientation.TR_BL, new int[]{0xFF1D4039, 0xFF142324, CARD});
        fill.setCornerRadius(dp(26));
        fill.setStroke(dp(1), 0xFF2A4842);
        card.setBackground(fill);
        card.setPadding(dp(18), dp(16), dp(18), dp(18));
        add(parent, card, 24);
        return card;
    }

    TextView label(String content, int size, int color, boolean bold) {
        TextView label = new TextView(this);
        label.setText(content);
        label.setTextSize(size);
        label.setTextColor(color);
        label.setIncludeFontPadding(false);
        label.setLineSpacing(dp(2), 1f);
        if (bold) label.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        return label;
    }

    TextView section(String title) {
        var t = label(title, 12, MUTED, true);
        t.setLetterSpacing(.12f);
        return t;
    }

    ImageView icon(int res, int size) {
        var image = new ImageView(this);
        image.setImageResource(res);
        image.setLayoutParams(new LinearLayout.LayoutParams(dp(size), dp(size)));
        image.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        return image;
    }

    GradientDrawable rounded(int color, int radius) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(color);
        drawable.setCornerRadius(dp(radius));
        return drawable;
    }

    RippleDrawable touch(int color, int radius) {
        return new RippleDrawable(ColorStateList.valueOf(0x4467978A), rounded(color, radius), rounded(LIGHT, radius));
    }

    Button button(String title, boolean primary, View.OnClickListener action) {
        var button = new Button(this);
        button.setAllCaps(false);
        button.setLetterSpacing(0);
        button.setTextSize(16);
        button.setText(title);
        button.setElevation(0);
        button.setStateListAnimator(null);
        button.setMinHeight(dp(54));
        button.setPadding(dp(14), dp(12), dp(14), dp(12));
        button.setBackground(touch(primary ? MINT : CARD, 16));
        button.setTextColor(primary ? BG : MINT);
        button.setOnClickListener(action);
        return button;
    }

    void add(LinearLayout parent, View view, int top) {
        var params = new LinearLayout.LayoutParams(-1, -2);
        params.topMargin = dp(top);
        parent.addView(view, params);
    }

    void expand(LinearLayout parent, View view, int start) {
        var params = new LinearLayout.LayoutParams(0, -2, 1);
        params.setMarginStart(dp(start));
        parent.addView(view, params);
    }

    int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
