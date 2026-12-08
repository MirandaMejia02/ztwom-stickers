package io.github.mirandamejia02.ztwom;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

public final class SharedZipProvider extends ContentProvider {
    private static final long RETENTION_MILLIS = TimeUnit.MINUTES.toMillis(30);
    private static final String TOKEN = "[0-9a-f-]{36}";
    private static final String NAME = "[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}\\.zip";

    static boolean acceptsName(String name) {
        return name != null && name.matches(NAME);
    }

    static File directory(File cache) {
        return new File(cache, "zip-para-whatsapp");
    }

    static File createDirectory(File root) throws java.io.IOException {
        return java.nio.file.Files.createDirectories(new File(root, UUID.randomUUID().toString()).toPath()).toFile();
    }

    static void delete(File directory) {
        File[] files = directory.listFiles();
        if (files != null) for (File file : files) file.delete();
        directory.delete();
    }

    static void deleteExpired(File root) {
        File[] entries = root.listFiles();
        if (entries == null) return;
        long cutoff = System.currentTimeMillis() - RETENTION_MILLIS;
        for (File entry : entries) {
            if (entry.getName().matches(TOKEN) && entry.lastModified() < cutoff) delete(entry);
        }
    }

    @Override public boolean onCreate() { return true; }
    @Override public String getType(Uri uri) { return "application/zip"; }

    private File resolve(Uri uri) {
        List<String> parts = uri.getPathSegments();
        if (parts.size() != 2 || !parts.get(0).matches(TOKEN) || !acceptsName(parts.get(1))) {
            return null;
        }
        File parent = new File(directory(getContext().getCacheDir()), parts.get(0));
        File file = new File(parent, parts.get(1));
        return file.isFile() ? file : null;
    }

    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] args, String order) {
        String[] columns = projection == null
            ? new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE} : projection;
        MatrixCursor cursor = new MatrixCursor(columns);
        File file = resolve(uri);
        if (file == null) return cursor;
        MatrixCursor.RowBuilder row = cursor.newRow();
        for (String column : columns) {
            row.add(switch (column) {
                case OpenableColumns.DISPLAY_NAME -> file.getName();
                case OpenableColumns.SIZE -> file.length();
                default -> null;
            });
        }
        return cursor;
    }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File file = resolve(uri);
        if (file == null || !"r".equals(mode)) throw new FileNotFoundException();
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri, String where, String[] args) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri, ContentValues values, String where, String[] args) {
        throw new UnsupportedOperationException();
    }
}
