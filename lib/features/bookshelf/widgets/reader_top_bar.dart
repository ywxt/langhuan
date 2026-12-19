import 'package:material_ui/material_ui.dart';

import '../../../shared/widgets/loading.dart';

class ReaderTopBar extends StatelessWidget {
  const ReaderTopBar({
    super.key,
    required this.topPadding,
    required this.chapterTitle,
    required this.backgroundColor,
    required this.titleTextStyle,
    required this.bookmarksTooltip,
    required this.refreshTooltip,
    required this.isRefreshing,
    required this.onBack,
    required this.onOpenBookmarks,
    required this.onRefresh,
    this.additionalActions = const [],
  });

  final double topPadding;
  final String chapterTitle;
  final Color backgroundColor;
  final TextStyle? titleTextStyle;
  final String bookmarksTooltip;
  final String refreshTooltip;
  final bool isRefreshing;
  final VoidCallback onBack;
  final VoidCallback onOpenBookmarks;
  final VoidCallback? onRefresh;
  final List<Widget> additionalActions;

  @override
  Widget build(BuildContext context) {
    return Container(
      color: backgroundColor,
      padding: EdgeInsets.only(top: topPadding),
      child: Row(
        children: [
          IconButton(icon: const Icon(Icons.arrow_back), onPressed: onBack),
          Expanded(
            child: Tooltip(
              message: chapterTitle,
              child: Text(
                chapterTitle,
                style: titleTextStyle,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
            ),
          ),
          IconButton(
            icon: const Icon(Icons.bookmarks_outlined),
            tooltip: bookmarksTooltip,
            onPressed: onOpenBookmarks,
          ),
          ...additionalActions,
          IconButton(
            icon: isRefreshing
                ? const LanghuanSpinner(size: 18)
                : const Icon(Icons.refresh),
            tooltip: refreshTooltip,
            onPressed: isRefreshing ? null : onRefresh,
          ),
        ],
      ),
    );
  }
}
