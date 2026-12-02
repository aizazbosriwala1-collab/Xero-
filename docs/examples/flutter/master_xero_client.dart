/// MASTER XERO API V1 — Flutter / Dart Integration Kit
/// Covers: Authentication, Fetching Products & Categories, Search, Quotes,
/// Order Creation, Wallet Lookup, and Order Tracking.

import 'dart:convert';
import 'package:http/http.dart' as http;

class MasterXeroFlutterClient {
  final String baseUrl;
  final String apiKey;

  MasterXeroFlutterClient({
    required this.baseUrl,
    required this.apiKey,
  });

  // 1. Authentication Headers
  Map<String, String> get _headers => {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'X-API-Key': apiKey,
      };

  Map<String, dynamic> _decodeResponse(http.Response res) {
    final Map<String, dynamic> body = jsonDecode(res.body) as Map<String, dynamic>;
    if (res.statusCode >= 400 || body['ok'] == false) {
      throw Exception('MASTER XERO API Error (${res.statusCode}): ${body['error'] ?? res.reasonPhrase}');
    }
    return body;
  }

  // 2. Fetching Categories & Product Families
  Future<Map<String, dynamic>> getCategories() async {
    final res = await http.get(Uri.parse('$baseUrl/categories'), headers: _headers);
    return _decodeResponse(res);
  }

  Future<Map<String, dynamic>> getProducts({String? categoryId, int page = 1, int pageSize = 20}) async {
    final uri = Uri.parse('$baseUrl/products').replace(queryParameters: {
      if (categoryId != null && categoryId.isNotEmpty) 'categoryId': categoryId,
      'page': '$page',
      'pageSize': '$pageSize',
    });
    final res = await http.get(uri, headers: _headers);
    return _decodeResponse(res);
  }

  Future<Map<String, dynamic>> getProduct(String productId) async {
    final res = await http.get(
      Uri.parse('$baseUrl/product/${Uri.encodeComponent(productId)}'),
      headers: _headers,
    );
    return _decodeResponse(res);
  }

  // 3. Search Product Families
  Future<Map<String, dynamic>> search(String keyword, {int page = 1, int pageSize = 12}) async {
    final uri = Uri.parse('$baseUrl/search').replace(queryParameters: {
      'q': keyword,
      'page': '$page',
      'pageSize': '$pageSize',
    });
    final res = await http.get(uri, headers: _headers);
    return _decodeResponse(res);
  }

  // 4. Live Quote
  Future<Map<String, dynamic>> getQuote(String productId, {int quantity = 1}) async {
    final uri = Uri.parse('$baseUrl/quote').replace(queryParameters: {
      'productId': productId,
      'quantity': '$quantity',
    });
    final res = await http.get(uri, headers: _headers);
    return _decodeResponse(res);
  }

  // 5. Order Creation (Idempotent)
  Future<Map<String, dynamic>> createOrder({
    required String productId,
    int quantity = 1,
    String? customerEmail,
    String? expectedUnitPrice,
    required String idempotencyKey,
  }) async {
    final res = await http.post(
      Uri.parse('$baseUrl/order'),
      headers: _headers,
      body: jsonEncode({
        'productId': productId,
        'quantity': quantity,
        if (customerEmail != null) 'customerEmail': customerEmail,
        if (expectedUnitPrice != null) 'expectedUnitPrice': expectedUnitPrice,
        'idempotencyKey': idempotencyKey,
      }),
    );
    return _decodeResponse(res);
  }

  // 6. Wallet Lookup & Partner Stats
  Future<Map<String, dynamic>> getWallet({int limit = 10}) async {
    final res = await http.get(Uri.parse('$baseUrl/wallet?limit=$limit'), headers: _headers);
    return _decodeResponse(res);
  }

  Future<Map<String, dynamic>> getStats() async {
    final res = await http.get(Uri.parse('$baseUrl/stats'), headers: _headers);
    return _decodeResponse(res);
  }

  // 7. Order Tracking & History
  Future<Map<String, dynamic>> getOrder(String orderId) async {
    final res = await http.get(
      Uri.parse('$baseUrl/order/${Uri.encodeComponent(orderId)}'),
      headers: _headers,
    );
    return _decodeResponse(res);
  }

  Future<Map<String, dynamic>> listOrders({int limit = 20}) async {
    final res = await http.get(Uri.parse('$baseUrl/orders?limit=$limit'), headers: _headers);
    return _decodeResponse(res);
  }
}
