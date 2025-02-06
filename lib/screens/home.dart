import 'package:flutter/material.dart';
import 'package:repo_tracker/utils/constants.dart';

class HomeScreen extends StatelessWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: _buildAppBar(),
      body: _buildBody(),
    );
  }

  AppBar _buildAppBar() {
    return AppBar(title: Text(Constant.appName));
  }

  Widget _buildBody() {
    return Container();
  }
}
