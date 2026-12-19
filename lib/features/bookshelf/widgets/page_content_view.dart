import 'package:material_ui/material_ui.dart';

import '../../../shared/theme/app_theme.dart';
import '../../../src/rust/api/types.dart';
import 'page_breaker.dart';
import 'paragraph_view.dart';

/// Renders a single computed [PageContent] — a list of [PageItem]s that
/// together fill one page of the horizontal-paging reader.
class PageContentView extends StatelessWidget {
  const PageContentView({
    super.key,
    required this.page,
    this.fontScale = 1.0,
    this.fontFamily,
    this.letterSpacing = 0.0,
    this.paragraphSpacing = LanghuanTheme.spaceMd,
    this.lineHeight = 1.8,
    this.selectedParagraphId,
    this.onParagraphLongPress,
    this.commentBadgeIds = const {},
    this.onParagraphComments,
  });

  final PageContent page;
  final double fontScale;
  final String? fontFamily;
  final double letterSpacing;
  final double paragraphSpacing;
  final double lineHeight;
  final String? selectedParagraphId;
  final void Function(
    String paragraphId,
    ParagraphContent paragraph,
    Rect globalRect,
  )?
  onParagraphLongPress;

  /// Identity strings of paragraphs that carry a comment badge (last
  /// fragment per source paragraph — see the content manager). Empty when
  /// comment badges are disabled.
  final Set<String> commentBadgeIds;

  /// Opens a paragraph's comments. Only invoked for items that show a badge.
  final void Function(String chapterId, ParagraphContent paragraph)?
  onParagraphComments;

  @override
  Widget build(BuildContext context) {
    final items = page.items;

    return ClipRect(
      // While a typography change re-paginates, the manager keeps the
      // previous page displayed (see ChapterContentManager): its measured
      // boundaries render at the new sizes and can exceed the page height.
      // A non-scrollable viewport lets that overflow clip silently instead
      // of tripping the Flex overflow assertion; pages fresh out of
      // pagination always fit their measured layout, so nothing changes
      // for them.
      child: SingleChildScrollView(
        physics: const NeverScrollableScrollPhysics(),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (int i = 0; i < items.length; i++) ...[
              // The gap plus the page's distributed leftover: pages that
              // broke at a text boundary stretch their gaps to fill the
              // page ([PageContent.extraGap]); other pages pass a zero
              // leftover.
              if (i > 0) SizedBox(height: paragraphSpacing + page.extraGap),
              _buildItem(items[i]),
            ],
          ],
        ),
      ),
    );
  }

  Widget _buildItem(PageItem item) {
    final source = item.source;
    final isSelected = selectedParagraphId == item.paragraphId;

    // The badge follows the final fragment of the source paragraph.
    final count = source.commentCount;
    final badgeCount =
        item.endOffset == null &&
            count != null &&
            count > 0 &&
            commentBadgeIds.contains(item.paragraphId)
        ? count
        : null;
    final badgeTap = badgeCount != null && onParagraphComments != null
        ? () => onParagraphComments!(page.chapterId, source)
        : null;
    return ParagraphView(
      paragraph: source,
      visibleText: item.isPartial ? item.visibleText : null,
      isContinuation: (item.startOffset ?? 0) > 0,
      continuesOnNextPage:
          source is ParagraphContent_Text &&
          item.endOffset != null &&
          item.endOffset! < source.content.length,
      fontScale: fontScale,
      fontFamily: fontFamily,
      letterSpacing: item.letterSpacing ?? letterSpacing,
      lineHeight: lineHeight,
      paragraphSpacing: LanghuanTheme.spaceSm,
      selected: isSelected,
      onLongPress: onParagraphLongPress == null
          ? null
          : (rect) => onParagraphLongPress!(item.paragraphId, source, rect),
      commentCount: badgeCount,
      badgeGap: item.badgeGap,
      badgeCompact: item.badgeCompact,
      onCommentTap: badgeTap,
    );
  }
}
