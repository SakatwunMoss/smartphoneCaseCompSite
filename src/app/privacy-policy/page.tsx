import type { Metadata } from "next";

import { Breadcrumbs } from "@/components/Breadcrumbs";
import { buildPageMetadata } from "@/lib/metadata";
import { SITE_NAME } from "@/lib/site";

export const metadata: Metadata = buildPageMetadata({
  title: "プライバシーポリシー",
  description: `${SITE_NAME}のプライバシーポリシー`,
  path: "/privacy-policy",
});

export default function PrivacyPolicyPage() {
  return (
    <div className="flex flex-1 flex-col px-6 py-10">
      <main className="mx-auto w-full max-w-3xl">
        <Breadcrumbs
          items={[
            { label: "ホーム", href: "/" },
            { label: "プライバシーポリシー", href: "/privacy-policy" },
          ]}
        />

        <h1 className="mb-8 text-3xl font-semibold tracking-tight text-gray-900">
          プライバシーポリシー
        </h1>

        <div className="space-y-8 text-sm leading-relaxed text-gray-600">
          <section>
            <h2 className="mb-3 text-lg font-medium text-gray-900">
              サイトについて
            </h2>
            <p>
              当サイト「{SITE_NAME}」は、家電の交換部品（替刃・替えブラシ等）を型番から検索できる個人運営のウェブサイトです。
            </p>
          </section>

          <section>
            <h2 className="mb-3 text-lg font-medium text-gray-900">
              広告について
            </h2>
            <p className="mb-3">
              当サイトでは、Googleアドセンスを含む第三者配信の広告サービスを利用する可能性があります。これらの広告配信事業者は、ユーザーの興味に応じた広告を表示するためにCookieを使用する場合があります。
            </p>
            <p className="mb-3">
              広告配信事業者が使用するCookieには、個人を特定する情報は含まれません。ユーザーは、ブラウザの設定によりCookieを無効にすることができます。
            </p>
            <p>
              Cookieを無効にした場合、一部のサービスが正しく動作しないことがあります。
            </p>
          </section>

          <section>
            <h2 className="mb-3 text-lg font-medium text-gray-900">
              アクセス解析について
            </h2>
            <p className="mb-3">
              当サイトでは、アクセス解析ツールとしてVercel
              AnalyticsおよびGoogleアナリティクスを使用しています。GoogleアナリティクスはCookieを使用してアクセス情報（閲覧ページ、利用環境など）を収集します。収集されるデータは匿名で、個人を特定するものではありません。
            </p>
            <p>
              データはGoogle社のプライバシーポリシーに基づいて管理されます。Cookieはブラウザの設定で無効にできます。詳しくは「
              <a
                href="https://policies.google.com/technologies/partner-sites"
                target="_blank"
                rel="noopener noreferrer"
                className="underline"
              >
                Googleのサービスを使用するサイトやアプリから収集した情報のGoogleによる使用
              </a>
              」をご覧ください。
            </p>
          </section>

          <section>
            <h2 className="mb-3 text-lg font-medium text-gray-900">
              掲載情報について
            </h2>
            <p>
              当サイトに掲載している適合情報・商品名・価格・画像等の情報は変更される場合があり、その正確性を保証するものではありません。商品の購入を検討される際は、必ず各販売元およびメーカー公式の最新情報をご確認ください。
            </p>
          </section>

          <section>
            <h2 className="mb-3 text-lg font-medium text-gray-900">
              プライバシーポリシーの変更
            </h2>
            <p>
              本ポリシーの内容は、予告なく変更される場合があります。変更後のプライバシーポリシーは、当サイトに掲載した時点から効力を生じるものとします。
            </p>
          </section>
        </div>
      </main>
    </div>
  );
}
