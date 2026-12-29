package in.kitsunekode.kunai;

import android.app.job.JobParameters;
import android.app.job.JobService;

/** Looks for a newer Kunai release about once a day. */
public final class UpdateJob extends JobService {
  private int run = -1;

  @Override
  public boolean onStartJob(JobParameters params) {
    run = Updater.get(this).runJob(() -> {
      if (run != -1) jobFinished(params, false);
      run = -1;
    });
    return run != -1;
  }

  @Override
  public boolean onStopJob(JobParameters params) {
    Updater.get(this).stopJob(run);
    run = -1;
    return true;
  }
}
