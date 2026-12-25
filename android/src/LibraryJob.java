package top.uesc.marathon;

import android.app.job.*;
import android.content.ComponentName;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;

public final class LibraryJob extends JobService {
    private static final int ID = 120;
    private JobParameters active;

    static void schedule(Context context) {
        int type = Library.get(context).wifiOnly() ? JobInfo.NETWORK_TYPE_UNMETERED : JobInfo.NETWORK_TYPE_ANY;
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        JobInfo existing = scheduler.getPendingJob(ID);
        if (existing == null || existing.getNetworkType() != type) {
            scheduler.schedule(new JobInfo.Builder(ID,new ComponentName(context,LibraryJob.class))
                    .setRequiredNetworkType(type).setRequiresBatteryNotLow(true)
                    .setPeriodic(6 * 60 * 60 * 1000L).build());
        }
    }

    @Override public boolean onStartJob(JobParameters params) {
        active = params;
        return Library.get(this).start("auto",() -> new Handler(Looper.getMainLooper()).post(() -> {
            if (active == params) {
                active = null;
                jobFinished(params,false);
            }
        }));
    }

    @Override public boolean onStopJob(JobParameters params) {
        if (active == params) {
            active = null;
            Library.get(this).stop();
        }
        return true;
    }
}
