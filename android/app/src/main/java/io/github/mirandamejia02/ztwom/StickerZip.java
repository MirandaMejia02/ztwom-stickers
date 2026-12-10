package io.github.mirandamejia02.ztwom;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;

import java.io.BufferedOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;

final class StickerZip {
    private StickerZip() {}

    static List<String> names(Path source) throws IOException {
        List<String> names = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        long remaining = ZipTransfer.MAX_BYTES;
        try (ZipFile zip = new ZipFile(source.toFile())) {
            Enumeration<? extends ZipEntry> entries = zip.entries();
            while (entries.hasMoreElements()) {
                ZipEntry entry = entries.nextElement();
                String name = entry.getName();
                long size = entry.getSize();
                if (!name.matches("sticker-[0-9]{3,6}\\.(webp|gif|png|jpe?g|mp4)")
                        || names.size() == 500 || !seen.add(name) || size <= 0 || size > remaining) {
                    throw new IOException("El ZIP contiene stickers incompatibles o supera el límite.");
                }
                remaining -= size;
                names.add(name);
            }
        }
        if (names.isEmpty()) throw new IOException("El ZIP no contiene stickers.");
        return names;
    }

    static Bitmap preview(Path source, String name) throws IOException {
        if (name.endsWith(".mp4")) return null;
        try (ZipFile zip = new ZipFile(source.toFile())) {
            ZipEntry entry = zip.getEntry(name);
            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inJustDecodeBounds = true;
            try (InputStream input = zip.getInputStream(entry)) {
                BitmapFactory.decodeStream(input, null, options);
            }
            int longest = Math.max(options.outWidth, options.outHeight);
            if (longest <= 0) return null;
            options.inSampleSize = Math.max(1, Integer.highestOneBit(longest / 96));
            options.inJustDecodeBounds = false;
            try (InputStream input = zip.getInputStream(entry)) {
                return BitmapFactory.decodeStream(input, null, options);
            }
        }
    }

    static void write(Path source, Path output, List<String> selected, int total) throws IOException {
        if (selected.size() == total) {
            Files.move(source, output);
            return;
        }
        try (ZipFile zip = new ZipFile(source.toFile());
             ZipOutputStream result = new ZipOutputStream(new BufferedOutputStream(Files.newOutputStream(output)))) {
            result.setLevel(0);
            byte[] buffer = new byte[65536];
            for (String name : selected) {
                ZipEntry entry = zip.getEntry(name);
                long remaining = entry.getSize();
                result.putNextEntry(new ZipEntry(name));
                try (InputStream input = zip.getInputStream(entry)) {
                    int read;
                    while ((read = input.read(buffer)) != -1) {
                        if (read > remaining || Thread.currentThread().isInterrupted()) {
                            throw new IOException("No pude preparar la selección.");
                        }
                        result.write(buffer, 0, read);
                        remaining -= read;
                    }
                    if (remaining != 0) throw new IOException("Un sticker llegó incompleto.");
                }
                result.closeEntry();
            }
        }
        if (Files.size(output) > ZipTransfer.MAX_BYTES) {
            throw new IOException("La selección supera el límite de 100 MB.");
        }
    }
}
