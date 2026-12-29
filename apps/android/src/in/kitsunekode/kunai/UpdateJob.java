package in.kitsunekode.kunai;

import android.app.job.JobParameters;
import android.app.job.JobService;

/** Looks for a newer Kunai release about once a day. */
public final class UpdateJob extends JobService {
  private int run = -1;
  private JobParameters active;

  @Override
  public boolean onStartJob(JobParameters params) {
    active = params;
    run = Updater.get(this).runJob(() -> {
      if (active != params) return;
      jobFinished(params, false);
      active = null;
      run = -1;
    });
    return run != -1;
  }

  @Override
  public boolean onStopJob(JobParameters params) {
    active = null;
    Updater.get(this).stopJob(run);
    run = -1;
    return true;
  }
}
