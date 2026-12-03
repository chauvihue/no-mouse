#include "logger.h"

static const char* kHeader =
    "t_us,ax_g,ay_g,az_g,gx_dps,gy_dps,gz_dps,temp_c,"
    "still,mode,stroke_state,a_fwd,a_left,yaw_dps,pitch_dps,vx,vy,rate_x,rate_y,clutch";

void Logger::setEnabled(bool on) {
  on_ = on;
  count_ = 0;
  if (on_) Serial.println(kHeader);
}

void Logger::log(uint32_t tUs, const ImuSample& s, const MotionState& m, const PointerMapper& p,
                 Vec2 outRate, bool clutch) {
  if (!on_) return;
  if (++count_ < cfg::LOG_DECIMATE) return;
  count_ = 0;
  Vec2 v = p.stroke().velocity();
  Serial.printf("%lu,%.4f,%.4f,%.4f,%.3f,%.3f,%.3f,%.2f,%d,%d,%d,%.4f,%.4f,%.3f,%.3f,%.4f,%.4f,%.1f,%.1f,%d\n",
                (unsigned long)tUs, s.accel_g.x, s.accel_g.y, s.accel_g.z,
                s.gyro_dps.x, s.gyro_dps.y, s.gyro_dps.z, s.temp_c,
                m.still ? 1 : 0, (int)p.mode(), (int)p.stroke().state(),
                m.a_fwd, m.a_left, m.yaw_rate_dps, m.pitch_down_dps,
                v.x, v.y, outRate.x, outRate.y, clutch ? 1 : 0);
}
