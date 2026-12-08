package io.github.mirandamejia02.ztwom;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.LruCache;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.BaseAdapter;
import android.widget.CheckBox;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.File;
import java.io.IOException;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

public final class ShareZipActivity extends Activity {
    private static final Uri LEGACY_LINK = Uri.parse("ztwom://whatsapp/enviar-zip");
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final ExecutorService previews = Executors.newSingleThreadExecutor();
    private volatile ZipTransfer transfer;
    private volatile boolean closed;
    private File incomingDirectory;
    private File outgoingRoot;
    private Path incomingZip;
    private String filename;
    private AlertDialog dialog;

    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Intent request = getIntent();
        Uri link = request.getData();
        if (Intent.ACTION_VIEW.equals(request.getAction()) && LEGACY_LINK.equals(link)) {
            fail("Actualizá el userscript de Android para enviar el ZIP directo a ZtwoM.");
            return;
        }
        if (!Intent.ACTION_VIEW.equals(request.getAction()) || link == null
                || !"ztwom".equals(link.getScheme()) || !"whatsapp".equals(link.getAuthority())
                || !"/recibir-zip".equals(link.getPath())) {
            finish();
            return;
        }

        String token = link.getQueryParameter("token");
        filename = link.getQueryParameter("nombre");
        if (token == null || !token.matches("[0-9a-f]{64}") || !SharedZipProvider.acceptsName(filename)) {
            fail("Volvé a preparar el ZIP en Firefox e intentá de nuevo.");
            return;
        }

        File incomingRoot = new File(getCacheDir(), "zip-en-tramite");
        outgoingRoot = SharedZipProvider.directory(getCacheDir());
        try {
            SharedZipProvider.deleteExpired(incomingRoot);
            SharedZipProvider.deleteExpired(outgoingRoot);
            incomingDirectory = SharedZipProvider.createDirectory(incomingRoot);
            incomingZip = new File(incomingDirectory, "entrada.zip").toPath();
        } catch (IOException error) {
            fail("No pude preparar el espacio temporal para recibir los stickers.");
            return;
        }
        dialog = new AlertDialog.Builder(this).setTitle("Recibiendo stickers")
            .setMessage("Esperando el ZIP de Firefox…")
            .setNegativeButton("Cancelar", (ignored, which) -> finish())
            .setOnCancelListener(ignored -> finish()).show();
        worker.execute(() -> receive(token));
    }

    private void receive(String token) {
        try {
            try (ZipTransfer receiver = new ZipTransfer(token)) {
                transfer = receiver;
                if (closed) return;
                receiver.receive(incomingZip);
            } finally {
                transfer = null;
            }
            List<String> names = StickerZip.names(incomingZip);
            runOnUiThread(() -> {
                if (!closed && !isFinishing()) select(names);
            });
        } catch (IOException error) {
            runOnUiThread(() -> {
                if (!closed && !isFinishing()) fail("No pude recibir el ZIP. Volvé a Firefox y reintentá.");
            });
        } finally {
            if (closed) SharedZipProvider.delete(incomingDirectory);
        }
    }

    private void select(List<String> names) {
        dialog.dismiss();
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(20), dp(10), dp(20), 0);

        TextView count = new TextView(this);
        count.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        content.addView(count);

        ListView list = new ListView(this);
        list.setDividerHeight(0);
        list.setAdapter(new StickerRows(names, count));
        content.addView(list, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(Math.min(288, names.size() * 54))));
        dialog = new AlertDialog.Builder(this).setTitle("Enviar a WhatsApp")
            .setView(content)
            .setNegativeButton("Cancelar", (ignored, which) -> finish())
            .setPositiveButton("Enviar", null)
            .setOnCancelListener(ignored -> finish()).show();

        StickerRows rows = (StickerRows) list.getAdapter();
        rows.updateCount();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view -> {
            List<String> selected = new ArrayList<>();
            for (String name : names) if (rows.selected.contains(name)) selected.add(name);
            if (selected.isEmpty()) return;

            dialog.dismiss();
            previews.shutdownNow();
            dialog = new AlertDialog.Builder(this).setTitle("Preparando el envío")
                .setMessage("Armando el ZIP con tu selección…")
                .setNegativeButton("Cancelar", (ignored, which) -> finish())
                .setOnCancelListener(ignored -> finish()).show();
            worker.execute(() -> prepareShare(selected, names.size()));
        });
    }

    private void prepareShare(List<String> selected, int total) {
        File destination = null;
        try {
            destination = SharedZipProvider.createDirectory(outgoingRoot);
            File archive = new File(destination, filename);
            StickerZip.write(incomingZip, archive.toPath(), selected, total);
            File prepared = destination;
            runOnUiThread(() -> {
                if (closed || isFinishing()) {
                    SharedZipProvider.delete(prepared);
                } else {
                    openWhatsApp(archive);
                }
            });
        } catch (IOException error) {
            if (destination != null) SharedZipProvider.delete(destination);
            runOnUiThread(() -> {
                if (!closed && !isFinishing()) fail("No pude preparar el ZIP con tu selección.");
            });
        } finally {
            SharedZipProvider.delete(incomingDirectory);
        }
    }

    private void openWhatsApp(File archive) {
        Uri attachment = new Uri.Builder().scheme("content").authority(getPackageName() + ".zip")
            .appendPath(archive.getParentFile().getName()).appendPath(archive.getName()).build();
        Intent send = new Intent(Intent.ACTION_SEND)
            .setType("application/zip")
            .putExtra(Intent.EXTRA_STREAM, attachment)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        send.setClipData(ClipData.newUri(getContentResolver(), "ZIP de ZtwoM", attachment));
        if (launch(send, "com.whatsapp") || launch(send, "com.whatsapp.w4b")) {
            File directory = archive.getParentFile();
            new Handler(Looper.getMainLooper()).postDelayed(() -> SharedZipProvider.delete(directory),
                TimeUnit.MINUTES.toMillis(30));
            finish();
        } else {
            SharedZipProvider.delete(archive.getParentFile());
            fail("No encontré WhatsApp instalado para recibir el ZIP.");
        }
    }

    private boolean launch(Intent send, String packageName) {
        try {
            startActivity(send.setPackage(packageName));
            return true;
        } catch (ActivityNotFoundException | SecurityException error) {
            return false;
        }
    }

    private void fail(String message) {
        Toast.makeText(this, message, Toast.LENGTH_LONG).show();
        finish();
    }

    @Override protected void onDestroy() {
        closed = true;
        ZipTransfer activeTransfer = transfer;
        if (activeTransfer != null) activeTransfer.close();
        previews.shutdownNow();
        worker.shutdownNow();
        if (dialog != null) dialog.dismiss();
        if (incomingDirectory != null) SharedZipProvider.delete(incomingDirectory);
        super.onDestroy();
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private final class StickerRows extends BaseAdapter {
        private final List<String> names;
        private final Set<String> selected;
        private final Set<String> pending = new HashSet<>();
        private final Set<String> unavailable = new HashSet<>();
        private final LruCache<String, Bitmap> thumbnails = new LruCache<>(24);
        private final TextView count;

        StickerRows(List<String> names, TextView count) {
            this.names = names;
            this.selected = new HashSet<>(names);
            this.count = count;
        }

        @Override public int getCount() { return names.size(); }
        @Override public String getItem(int position) { return names.get(position); }
        @Override public long getItemId(int position) { return position; }

        void updateCount() {
            int size = selected.size();
            count.setText(size + " de " + names.size() + " seleccionados");
            if (dialog != null && dialog.getButton(AlertDialog.BUTTON_POSITIVE) != null) {
                dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(size != 0);
            }
        }

        @Override public View getView(int position, View recycled, ViewGroup parent) {
            LinearLayout row = (LinearLayout) recycled;
            if (row == null) {
                row = new LinearLayout(ShareZipActivity.this);
                row.setGravity(Gravity.CENTER_VERTICAL);
                ImageView preview = new ImageView(ShareZipActivity.this);
                preview.setScaleType(ImageView.ScaleType.FIT_CENTER);
                LinearLayout.LayoutParams image = new LinearLayout.LayoutParams(dp(42), dp(42));
                image.setMarginEnd(dp(8));
                row.addView(preview, image);
                CheckBox check = new CheckBox(ShareZipActivity.this);
                check.setMinHeight(dp(54));
                row.addView(check, new LinearLayout.LayoutParams(0, dp(54), 1));
            }
            String name = getItem(position);
            ImageView image = (ImageView) row.getChildAt(0);
            CheckBox check = (CheckBox) row.getChildAt(1);
            Bitmap thumbnail = thumbnails.get(name);
            image.setImageBitmap(thumbnail);
            check.setOnCheckedChangeListener(null);
            check.setChecked(selected.contains(name));
            check.setText("Sticker " + (position + 1) + (name.endsWith(".mp4") ? " · Video" : ""));
            check.setOnCheckedChangeListener((button, checked) -> {
                if (checked) selected.add(name); else selected.remove(name);
                updateCount();
            });
            if (thumbnail == null && !name.endsWith(".mp4") && !unavailable.contains(name)
                    && !previews.isShutdown() && pending.add(name)) {
                previews.execute(() -> loadPreview(name));
            }
            return row;
        }

        private void loadPreview(String name) {
            Bitmap loaded;
            try {
                loaded = StickerZip.preview(incomingZip, name);
            } catch (IOException error) {
                loaded = null;
            }
            Bitmap thumbnail = loaded;
            runOnUiThread(() -> {
                if (closed || previews.isShutdown()) return;
                pending.remove(name);
                if (thumbnail == null) unavailable.add(name); else thumbnails.put(name, thumbnail);
                notifyDataSetChanged();
            });
        }
    }
}
