package in.kitsunekode.kunai;

import android.app.job.JobParameters;
import android.app.job.JobService;

/** Looks for a newer Kunai release about once a day. */
public final class UpdateJob extends JobService {
  @Override
  public boolean onStartJob(JobParameters params) {
    Updater.get(this).runJob(() -> jobFinished(params, false));
    return true;
  }

  @Override
  public boolean onStopJob(JobParameters params) {
    Updater.get(this).cancelActive();
    return true;
  }
}
