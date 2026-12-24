package in.kitsunekode.kunai;

import org.json.JSONException;
import org.json.JSONObject;

/** What the page says is on. */
final class Playing {
  final String title;
  final String detail;
  final String poster;
  final boolean paused;
  final long position;
  final long duration;
  final int width;
  final int height;

  Playing(String json) throws JSONException {
    JSONObject said = new JSONObject(json);
    title = said.optString("title", "Kunai");
    detail = said.optString("detail", "");
    poster = said.optString("poster", "");
    paused = said.optBoolean("paused");
    position = Math.round(said.optDouble("position", 0) * 1000);
    duration = Math.round(said.optDouble("duration", 0) * 1000);
    width = said.optInt("width");
    height = said.optInt("height");
  }
}
