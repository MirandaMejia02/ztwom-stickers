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

// El instalador recibe acceso temporal de lectura únicamente al APK verificado.
public final class UpdateProvider extends ContentProvider {
    static final String MIME = "application/vnd.android.package-archive";

    static Uri uri(String id, File apk) {
        return new Uri.Builder().scheme("content").authority(id + ".update").appendPath(apk.getName()).build();
    }

    private File resolve(Uri uri) {
        var s = Updates.state;
        if (s.phase() != Updates.Phase.READY || !uri(getContext().getPackageName(), s.file()).equals(uri)) return null;
        return s.file();
    }

    @Override public boolean onCreate() { return true; }
    @Override public String getType(Uri uri) { return MIME; }
    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File file = resolve(uri);
        if (file == null || !"r".equals(mode)) throw new FileNotFoundException();
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] args, String order) {
        var columns = projection != null ? projection : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        var result = new MatrixCursor(columns);
        File file = resolve(uri);
        if (file != null) {
            var row = result.newRow();
            for (String column : columns) row.add(switch (column) {
                case OpenableColumns.DISPLAY_NAME -> file.getName();
                case OpenableColumns.SIZE -> file.length();
                default -> null;
            });
        }
        return result;
    }
    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri, String where, String[] args) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri, ContentValues values, String where, String[] args) { throw new UnsupportedOperationException(); }
}
