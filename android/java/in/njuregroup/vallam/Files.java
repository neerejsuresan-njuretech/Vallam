package in.njuregroup.vallam;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;

/** Hands one saved file, such as an invoice, to the app that was picked to open or send it. Read only. */
public class Files extends ContentProvider {
    static final String AUTHORITY = "in.njuregroup.vallam.files";

    static File folder(Context c) { File f = new File(c.getCacheDir(), "out"); f.mkdirs(); return f; }
    static Uri uri(File f) { return new Uri.Builder().scheme("content").authority(AUTHORITY).appendPath(f.getName()).build(); }

    private File file(Uri u) throws FileNotFoundException {
        String name = u.getLastPathSegment();
        File f = name == null ? null : new File(folder(getContext()), new File(name).getName());
        if (f == null || u.getPathSegments().size() != 1 || !f.isFile()) throw new FileNotFoundException(String.valueOf(u));
        return f;
    }

    @Override public boolean onCreate() { return true; }

    @Override public ParcelFileDescriptor openFile(Uri u, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) throw new FileNotFoundException("Read only");
        return ParcelFileDescriptor.open(file(u), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override public Cursor query(Uri u, String[] want, String where, String[] args, String order) {
        String[] cols = want != null ? want : new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
        MatrixCursor out = new MatrixCursor(cols, 1);
        try {
            File f = file(u);
            Object[] row = new Object[cols.length];
            for (int i = 0; i < cols.length; i++) row[i] = OpenableColumns.DISPLAY_NAME.equals(cols[i]) ? f.getName() : OpenableColumns.SIZE.equals(cols[i]) ? (Object) f.length() : null;
            out.addRow(row);
        } catch (FileNotFoundException gone) { /* an empty answer */ }
        return out;
    }

    static String type(String name) {
        String n = name.toLowerCase(java.util.Locale.ROOT);
        return n.endsWith(".pdf") ? "application/pdf" : n.endsWith(".csv") ? "text/csv" : n.endsWith(".json") ? "application/json" : "application/octet-stream";
    }

    @Override public String getType(Uri u) { return type(String.valueOf(u.getLastPathSegment())); }
    @Override public Uri insert(Uri u, ContentValues v) { return null; }
    @Override public int delete(Uri u, String w, String[] a) { return 0; }
    @Override public int update(Uri u, ContentValues v, String w, String[] a) { return 0; }
}
