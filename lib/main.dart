import 'package:flutter/material.dart';
import 'package:repo_tracker/screens/home.dart';
import 'package:repo_tracker/utils/constants.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const RepoTrackerApp());
}

class RepoTrackerApp extends StatelessWidget {
  const RepoTrackerApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: Constant.appName,
      theme: ThemeData(
        primaryColor: Constant.primaryColor,
        colorScheme: ColorScheme.fromSeed(seedColor: Constant.primaryColor),
        useMaterial3: false,
      ),
      home: const HomeScreen(),
    );
  }
}
