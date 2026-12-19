import 'package:flutter/gestures.dart' show DeviceGestureSettings;
import 'package:flutter/widgets.dart';

/// Share the same touch threshold for horizontal and vertical reading.
class ReaderDragRegion extends StatelessWidget {
  const ReaderDragRegion({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.of(context);
    final slop = media.gestureSettings.touchSlop;
    return MediaQuery(
      data: slop != null && slop <= 8
          ? media
          : media.copyWith(
              gestureSettings: const DeviceGestureSettings(touchSlop: 8),
            ),
      child: child,
    );
  }
}
