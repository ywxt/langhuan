import 'package:material_ui/material_ui.dart';

import '../../../l10n/app_localizations.dart';
import '../../../shared/theme/app_theme.dart';
import 'comment_cards.dart';
import 'comments_controller.dart';

class CommentsFooter extends StatelessWidget {
  const CommentsFooter({super.key, required this.controller});

  final CommentsController controller;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    if (controller.error != null) {
      return CommentsErrorBlock(
        error: controller.error,
        onRetry: controller.loadMore,
        feedId: controller.feedId,
        onAuthenticated: controller.refresh,
      );
    }
    if (controller.loading) {
      return const Padding(
        padding: EdgeInsets.all(LanghuanTheme.spaceLg),
        child: Center(child: CircularProgressIndicator()),
      );
    }
    if (controller.hasMore) {
      return Padding(
        padding: const EdgeInsets.all(LanghuanTheme.spaceSm),
        child: Center(
          child: TextButton(
            onPressed: controller.loadMore,
            child: Text(l10n.commentsMore),
          ),
        ),
      );
    }
    return Padding(
      padding: const EdgeInsets.all(LanghuanTheme.spaceLg),
      child: Center(
        child: Text(
          l10n.commentsEnd,
          style: Theme.of(context).textTheme.bodySmall?.copyWith(
            color: Theme.of(context).colorScheme.onSurfaceVariant,
          ),
        ),
      ),
    );
  }
}
