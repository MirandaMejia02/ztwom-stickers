package io.github.mirandamejia02.ztwom;

import android.app.Activity;
import android.app.Instrumentation;
import android.os.Bundle;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.net.URL;

public final class UpdateTests extends Instrumentation {
    private static final String SHA = "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    @Override public void onCreate(Bundle args) {
        super.onCreate(args);
        start();
    }

    @Override public void onStart() {
        Bundle result = new Bundle();
        try {
            testSelection();
            testIntegrity();
            testAndroid();
            result.putString("stream", "OK: versiones, origen, integridad, permisos y rechazo de reinstalación\n");
            finish(Activity.RESULT_OK, result);
        } catch (Throwable error) {
            result.putString("stream", android.util.Log.getStackTraceString(error));
            finish(Activity.RESULT_CANCELED, result);
        }
    }

    private static void check(boolean condition) {
        if (!condition) throw new AssertionError();
    }

    private static JSONObject release(String version, boolean draft) throws Exception {
        var r = new GithubReleases.Release(version, 3, SHA);
        var asset = new JSONObject().put("name", r.name()).put("state", "uploaded")
            .put("size", r.size()).put("digest", SHA);
        return new JSONObject().put("tag_name", "v" + version).put("draft", draft)
            .put("prerelease", true).put("assets", new JSONArray().put(asset));
    }

    private static void testSelection() throws Exception {
        var data = new JSONArray().put(release("0.1.10-alpha", false)).put(release("0.1.9-alpha", false))
            .put(release("9.0.0-alpha", true)).put(release("bad", false));
        check(GithubReleases.select(data).version().equals("0.1.10-alpha"));
        check(GithubReleases.compare("1.0.0", "1.0.0-alpha") > 0);
        check(GithubReleases.compare("0.1.20-alpha", "0.1.21-alpha") < 0);
        check(GithubReleases.compare("0.1.21-alpha", "0.1.21-alpha") == 0);
        var asset = data.getJSONObject(0).getJSONArray("assets").getJSONObject(0);
        asset.put("name", "otro.apk");
        check(GithubReleases.select(data).version().equals("0.1.9-alpha"));
        asset.put("name", "ZtwoM-Android-0.1.10-alpha-arm64.apk").put("digest", "sha256:fake");
        try { GithubReleases.select(data); throw new AssertionError(); } catch (IOException expected) {}
        asset.put("digest", SHA).put("size", GithubReleases.MAX_APK + 1);
        try { GithubReleases.select(data); throw new AssertionError(); } catch (IOException expected) {}
        check(GithubReleases.trusted(new URL("https://release-assets.githubusercontent.com/a")));
        for (String url : new String[]{"http://github.com/", "https://github.com.example.org/",
                "https://github.com:8080/", "https://user@github.com/"}) {
            check(!GithubReleases.trusted(new URL(url)));
        }
    }

    private static void testIntegrity() throws Exception {
        var r = new GithubReleases.Release("0.1.21-alpha", 3, SHA);
        var bytes = new ByteArrayOutputStream();
        GithubReleases.copyVerified(r, new ByteArrayInputStream("abc".getBytes()), bytes, n -> check(n == 100));
        check(bytes.toString().equals("abc"));
        for (String sample : new String[]{"abd", "ab", "abcd"}) {
            try {
                GithubReleases.copyVerified(r, new ByteArrayInputStream(sample.getBytes()), bytes, n -> {});
                throw new AssertionError();
            } catch (SecurityException expected) {}
        }
    }

    private void testAndroid() throws Exception {
        var app = getTargetContext();
        var pm = app.getPackageManager();
        var provider = pm.resolveContentProvider(app.getPackageName() + ".update", 0);
        check(provider != null && !provider.exported && provider.grantUriPermissions);
        var apk = new File(app.getApplicationInfo().sourceDir);
        try {
            Updates.verify(app, apk, new GithubReleases.Release(Updates.version(app), apk.length(), SHA));
            throw new AssertionError();
        } catch (SecurityException expected) {}
    }
}
